import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { IssueComment, RequestDetail, RequestWaitItem } from "@paperclipai/shared";
import { ArrowLeft, ExternalLink, FileText, Paperclip, Pencil } from "lucide-react";
import { Link, useParams } from "@/lib/router";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { agentsApi } from "../../api/agents";
import { ApiError } from "../../api/client";
import { authApi } from "../../api/auth";
import { issuesApi } from "../../api/issues";
import { requestKeys, requestsApi } from "../../api/requests";
import { EmptyState } from "../../components/EmptyState";
import { MarkdownBody } from "../../components/MarkdownBody";
import { PageSkeleton } from "../../components/PageSkeleton";
import { DecisionInteractionAnswer } from "../../components/departments/decisions/DecisionInteractionAnswer";
import { RequestFormDialog } from "../../components/requests/RequestFormDialog";
import {
  answeredQuestionOf,
  answerText,
  columnLabelKey,
  formatDay,
  formatMoment,
  waitNames,
  type AnsweredQuestion,
} from "../../components/requests/request-model";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useToastActions } from "../../context/ToastContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";

function taskPath(task: { id: string; identifier: string | null }) {
  return `/issues/${task.identifier ?? task.id}`;
}

function decisionPath(wait: RequestWaitItem): string | null {
  if (!wait.interactionId) return null;
  return wait.interactionKind?.startsWith("approval:")
    ? `/decision-center/approval/${wait.interactionId}`
    : `/decision-center/interaction/${wait.interactionId}`;
}

/**
 * One request (fork, Talepler): what was asked, what waits for whom (the
 * request's own question is answered right here), its tasks, the assistant's
 * brief, the conversation with the request assistant, and Tamam / Eksik var.
 */
export function RequestPage() {
  const { requestId = "" } = useParams<{ requestId: string }>();
  const { t } = useForkTranslation();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const query = useQuery({
    queryKey: requestKeys.detail(requestId),
    queryFn: () => requestsApi.detail(requestId),
    enabled: Boolean(requestId),
    refetchInterval: 20_000,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 2,
  });

  useEffect(() => {
    setBreadcrumbs([
      { label: t("requests.title"), href: "/requests" },
      ...(query.data ? [{ label: query.data.title }] : []),
    ]);
  }, [query.data, setBreadcrumbs, t]);

  if (query.isLoading) return <PageSkeleton />;
  if (query.isError) {
    const missing = query.error instanceof ApiError && query.error.status === 404;
    return (
      <div className="p-4 md:p-6">
        {missing ? (
          <EmptyState icon={FileText} title={t("requests.detail.notFound")} message={t("requests.detail.notFoundText")} />
        ) : (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
            <span>{t("requests.detail.loadError")}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        )}
      </div>
    );
  }
  if (!query.data) return null;
  return <RequestView request={query.data} companyId={selectedCompanyId ?? query.data.companyId} />;
}

function RequestView({ request, companyId }: { request: RequestDetail; companyId: string }) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const [editOpen, setEditOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: requestKeys.detail(request.id) });
    await queryClient.invalidateQueries({ queryKey: requestKeys.company(request.companyId) });
    await queryClient.invalidateQueries({ queryKey: queryKeys.issues.comments(request.id) });
  };

  const accept = useMutation({
    mutationFn: () => requestsApi.accept(request.id),
    onSuccess: async () => {
      await refresh();
      pushToast({ title: t("requests.detail.actions.accepted"), tone: "success" });
    },
    onError: (error) => pushToast({ title: t("requests.detail.actions.error"), body: error instanceof Error ? error.message : undefined, tone: "error" }),
  });

  const closed = request.column === "done" || request.column === "cancelled";
  const meta: Array<{ label: string; value: string | null }> = [
    { label: t("requests.detail.requester"), value: request.requester.name ?? t("requests.card.unknownPerson") },
    { label: t("requests.detail.holder"), value: closed ? null : request.holder?.name ?? null },
    { label: t("requests.detail.product"), value: request.project?.name ?? null },
    { label: t("requests.detail.priority"), value: t(`requests.priority.${request.priority}`) },
    { label: t("requests.detail.due"), value: formatDay(request.dueOn, i18n.language) },
    { label: t("requests.detail.created"), value: formatMoment(request.createdAt, i18n.language) },
  ];

  return (
    <div className="flex flex-col gap-5 p-4 md:p-6">
      <Link to="/requests" className="inline-flex min-h-9 items-center gap-1.5 self-start text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" />
        {t("requests.detail.back")}
      </Link>

      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground">
            {t(columnLabelKey(request.column))}
          </span>
          {request.closedReason && request.closedReason !== "cancelled" ? (
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              {t(`requests.detail.closed.${request.closedReason}`)}
            </span>
          ) : null}
          {request.stalled ? (
            <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-medium text-destructive">{t("requests.card.stalled")}</span>
          ) : null}
          {request.source === "trello_import" ? (
            <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">{t("requests.detail.sourceTrello")}</span>
          ) : null}
          {request.identifier ? <span className="text-xs text-muted-foreground">{request.identifier}</span> : null}
        </div>
        <h1 className="break-words text-xl font-semibold text-foreground">{request.title}</h1>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
          {meta
            .filter((item) => item.value)
            .map((item) => (
              <div key={item.label} className="flex min-w-0 flex-col">
                <dt className="text-xs text-muted-foreground">{item.label}</dt>
                <dd className="break-words text-foreground">{item.value}</dd>
              </div>
            ))}
        </dl>
        <div className="flex flex-wrap items-center gap-2">
          {request.canAccept ? (
            <Button type="button" onClick={() => accept.mutate()} disabled={accept.isPending} title={t("requests.detail.actions.acceptHint")}>
              {t("requests.detail.actions.accept")}
            </Button>
          ) : null}
          {request.canReopen ? (
            <Button type="button" variant="outline" onClick={() => setReopenOpen(true)}>
              {t(request.column === "done" ? "requests.detail.actions.reopenClosed" : "requests.detail.actions.reopen")}
            </Button>
          ) : null}
          {request.canEdit ? (
            <Button type="button" variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="size-4" aria-hidden="true" />
              {t("requests.detail.actions.edit")}
            </Button>
          ) : null}
          <Button asChild variant="ghost">
            <Link to={taskPath(request)}>
              <ExternalLink className="size-4" aria-hidden="true" />
              {t("requests.detail.openTask")}
            </Link>
          </Button>
          {request.canCancel ? (
            <Button type="button" variant="ghost" className="text-destructive" onClick={() => setCancelOpen(true)}>
              {t("requests.detail.actions.cancel")}
            </Button>
          ) : null}
        </div>
        {request.autoCloseAt ? (
          <p className="text-sm text-muted-foreground">
            {t("requests.detail.autoClose", { date: formatMoment(request.autoCloseAt, i18n.language) })}
          </p>
        ) : null}
      </header>

      <div className="grid gap-5 lg:grid-cols-3">
        <div className="flex flex-col gap-5 lg:col-span-2">
          <Panel title={t("requests.form.description")}>
            {request.description ? (
              <MarkdownBody>{request.description}</MarkdownBody>
            ) : (
              <p className="text-sm text-muted-foreground">{t("requests.detail.noDescription")}</p>
            )}
          </Panel>
          <WaitsPanel request={request} companyId={companyId} onAnswered={refresh} />
          {request.brief ? (
            <Panel title={t("requests.detail.briefTitle")}>
              <MarkdownBody>{request.brief.body}</MarkdownBody>
            </Panel>
          ) : null}
          <Conversation request={request} companyId={companyId} onSent={refresh} />
        </div>
        <div className="flex flex-col gap-5">
          <Panel title={t("requests.detail.tasksTitle")}>
            {request.tasks.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("requests.detail.tasksEmpty")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {request.tasks.map((task) => (
                  <li key={task.id} className="flex flex-col gap-0.5 rounded-lg border border-border p-2.5">
                    <Link to={taskPath(task)} className="break-words text-sm font-medium text-foreground hover:underline">
                      {task.identifier ? `${task.identifier} · ` : ""}
                      {task.title}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {t(`requests.detail.taskStatus.${task.status}`, { defaultValue: task.status })}
                      {task.assignee?.name ? ` · ${task.assignee.name}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Attachments requestId={request.id} companyId={companyId} canAdd={request.canEdit} />
        </div>
      </div>

      <RequestFormDialog open={editOpen} onOpenChange={setEditOpen} companyId={companyId} request={request} />
      <ReopenDialog open={reopenOpen} onOpenChange={setReopenOpen} request={request} onDone={refresh} />
      <CancelDialog open={cancelOpen} onOpenChange={setCancelOpen} request={request} onDone={refresh} />
    </div>
  );
}

function Panel({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-3 rounded-xl border border-border bg-card p-4", className)}>
      <h2 id={id} className="text-base font-semibold text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

function WaitsPanel({ request, companyId, onAnswered }: { request: RequestDetail; companyId: string; onAnswered: () => Promise<void> }) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  return (
    <Panel title={t("requests.detail.waitsTitle")}>
      {request.waits.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("requests.detail.waitsEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {request.waits.map((wait) => {
            const answerHere = wait.onRequest && wait.mine && wait.interactionId && !wait.interactionKind?.startsWith("approval:");
            const link = wait.kind === "check"
              ? null
              : wait.kind === "task"
                ? taskPath({ id: wait.issueId, identifier: wait.issueIdentifier })
                : decisionPath(wait);
            return (
              <li
                key={`${wait.kind}-${wait.interactionId ?? wait.issueId}`}
                className={cn("flex flex-col gap-2 rounded-lg border p-3", wait.mine ? "border-primary" : "border-border")}
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={cn(
                      "rounded-md px-2 py-0.5 font-medium",
                      wait.mine ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {wait.mine ? t("requests.detail.waitMine") : t("requests.detail.waitFrom", { names: waitNames(wait, t) })}
                  </span>
                  <span className="text-muted-foreground">
                    {t(
                      wait.kind === "task"
                        ? "requests.detail.waitTask"
                        : wait.kind === "check"
                          ? "requests.detail.waitCheck"
                          : "requests.detail.waitQuestion",
                    )}
                    {!wait.onRequest ? ` · ${wait.issueIdentifier ?? wait.issueTitle}` : ""}
                  </span>
                </div>
                {/* The answer controls ask the question themselves. */}
                {!answerHere ? (
                  <span className="break-words text-sm font-medium text-foreground">
                    {wait.kind === "check" ? t("requests.detail.checkWait") : wait.title}
                  </span>
                ) : null}
                {answerHere ? (
                  <DecisionInteractionAnswer
                    companyId={companyId}
                    issueId={wait.issueId}
                    interactionId={wait.interactionId!}
                    onResolved={(outcome) => {
                      if (outcome) pushToast({ title: t("requests.detail.answered"), tone: "success" });
                      void onAnswered();
                    }}
                  />
                ) : link ? (
                  <Link to={link} className="self-start text-sm font-medium text-primary hover:underline">
                    {wait.kind === "task" ? t("requests.detail.goToTask") : t("requests.detail.openDecision")}
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function Conversation({ request, companyId, onSent }: { request: RequestDetail; companyId: string; onSent: () => Promise<void> }) {
  const { t, i18n } = useForkTranslation();
  const { pushToast } = useToastActions();
  const formId = useId();
  const [body, setBody] = useState("");
  const comments = useQuery({
    queryKey: queryKeys.issues.comments(request.id),
    queryFn: () => issuesApi.listComments(request.id, { order: "asc", limit: 200 }),
    refetchInterval: 20_000,
  });
  const { data: agents } = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    enabled: Boolean(companyId),
  });
  const { data: session } = useQuery({ queryKey: queryKeys.auth.session, queryFn: () => authApi.getSession() });
  const viewerUserId = session?.user?.id ?? session?.session?.userId ?? null;

  const names = useMemo(() => {
    const map = new Map<string, string>();
    map.set(request.requester.userId, request.requester.name ?? t("requests.card.unknownPerson"));
    for (const wait of request.waits) for (const person of wait.waitingOn) if (person.name) map.set(person.userId, person.name);
    for (const agent of agents ?? []) map.set(agent.id, agent.name);
    return map;
  }, [agents, request, t]);

  function author(comment: IssueComment): string {
    if (comment.authorType === "system") return t("requests.detail.system");
    if (comment.authorAgentId) return names.get(comment.authorAgentId) ?? "?";
    if (comment.authorUserId) return names.get(comment.authorUserId) ?? (comment.authorUserId === viewerUserId ? session?.user?.name ?? "?" : t("requests.card.unknownPerson"));
    return "?";
  }

  const send = useMutation({
    mutationFn: () => issuesApi.addComment(request.id, body.trim()),
    onSuccess: async () => {
      setBody("");
      await onSent();
    },
    onError: (error) => pushToast({ title: t("requests.detail.commentError"), body: error instanceof Error ? error.message : undefined, tone: "error" }),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!body.trim()) return;
    send.mutate();
  }

  const interactions = useQuery({
    queryKey: queryKeys.issues.interactions(request.id),
    queryFn: () => issuesApi.listInteractions(request.id),
    refetchInterval: 20_000,
  });
  // Trello-like: the questions asked on the request and their answers sit in the same stream as the comments.
  const entries = useMemo(() => {
    const items: Array<{ key: string; at: string; comment?: IssueComment; question?: AnsweredQuestion }> = [];
    for (const comment of comments.data ?? []) {
      if (comment.body?.trim()) items.push({ key: `c-${comment.id}`, at: String(comment.createdAt), comment });
    }
    for (const interaction of interactions.data ?? []) {
      const answered = answeredQuestionOf(interaction);
      if (answered) items.push({ key: `q-${interaction.id}`, at: answered.at, question: answered });
    }
    return items.sort((a, b) => a.at.localeCompare(b.at));
  }, [comments.data, interactions.data]);

  return (
    <Panel title={t("requests.detail.conversationTitle")}>
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("requests.detail.conversationEmpty")}</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {entries.map((entry) =>
            entry.comment ? (
              <li key={entry.key} className="flex flex-col gap-1 rounded-lg bg-muted/40 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{author(entry.comment)}</span>
                  <span>{formatMoment(entry.at, i18n.language)}</span>
                </div>
                <MarkdownBody className="text-sm">{entry.comment.body}</MarkdownBody>
              </li>
            ) : entry.question ? (
              <li key={entry.key} className="flex flex-col gap-1 rounded-lg border border-border p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{t("requests.detail.questionLabel")}</span>
                  <span>{formatMoment(entry.at, i18n.language)}</span>
                </div>
                <span className="break-words text-sm text-foreground">{entry.question.prompt}</span>
                <span className="break-words text-sm text-muted-foreground">
                  {t("requests.detail.answerLabel")}: {answerText(entry.question, t)}
                </span>
              </li>
            ) : null,
          )}
        </ol>
      )}
      {request.column !== "cancelled" ? (
        <form className="flex flex-col gap-2" onSubmit={submit}>
          <Label htmlFor={`${formId}-comment`} className="sr-only">
            {t("requests.detail.commentLabel")}
          </Label>
          <Textarea
            id={`${formId}-comment`}
            value={body}
            rows={3}
            placeholder={t("requests.detail.commentPlaceholder")}
            onChange={(event) => setBody(event.target.value)}
          />
          <Button type="submit" className="self-end" disabled={send.isPending || !body.trim()}>
            {t("requests.detail.send")}
          </Button>
        </form>
      ) : null}
    </Panel>
  );
}

function Attachments({ requestId, companyId, canAdd }: { requestId: string; companyId: string; canAdd: boolean }) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const inputRef = useRef<HTMLInputElement>(null);
  const attachments = useQuery({
    queryKey: queryKeys.issues.attachments(requestId),
    queryFn: () => issuesApi.listAttachments(requestId),
  });
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) await issuesApi.uploadAttachment(companyId, requestId, file);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.issues.attachments(requestId) }),
    onError: (error) => pushToast({ title: t("requests.detail.attachError"), body: error instanceof Error ? error.message : undefined, tone: "error" }),
  });
  const list = attachments.data ?? [];
  return (
    <Panel title={t("requests.detail.attachmentsTitle")}>
      {list.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("requests.detail.attachmentsEmpty")}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {list.map((attachment) => (
            <li key={attachment.id}>
              <a
                href={attachment.contentPath}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-9 items-center gap-1.5 break-all text-sm text-primary hover:underline"
              >
                <Paperclip className="size-4 shrink-0" aria-hidden="true" />
                {attachment.originalFilename ?? attachment.id}
              </a>
            </li>
          ))}
        </ul>
      )}
      {canAdd ? (
        <>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = "";
              if (files.length > 0) upload.mutate(files);
            }}
          />
          <Button type="button" variant="outline" className="self-start" disabled={upload.isPending} onClick={() => inputRef.current?.click()}>
            <Paperclip className="size-4" aria-hidden="true" />
            {t("requests.detail.attach")}
          </Button>
        </>
      ) : null}
    </Panel>
  );
}

function ReopenDialog({
  open,
  onOpenChange,
  request,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: RequestDetail;
  onDone: () => Promise<void>;
}) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const formId = useId();
  const [note, setNote] = useState("");
  useEffect(() => {
    if (open) setNote("");
  }, [open]);
  const reopen = useMutation({
    mutationFn: () => requestsApi.reopen(request.id, note.trim()),
    onSuccess: async () => {
      await onDone();
      pushToast({ title: t("requests.detail.actions.reopened"), tone: "success" });
      onOpenChange(false);
    },
    onError: (error) => pushToast({ title: t("requests.detail.actions.error"), body: error instanceof Error ? error.message : undefined, tone: "error" }),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("requests.detail.actions.reopenTitle")}</DialogTitle>
          <DialogDescription>{t("requests.detail.actions.reopenText")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (note.trim()) reopen.mutate();
          }}
        >
          <Label htmlFor={`${formId}-note`} className="sr-only">
            {t("requests.detail.actions.reopenTitle")}
          </Label>
          <Textarea
            id={`${formId}-note`}
            value={note}
            rows={4}
            autoFocus
            placeholder={t("requests.detail.actions.reopenPlaceholder")}
            onChange={(event) => setNote(event.target.value)}
          />
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("requests.detail.actions.keep")}
            </Button>
            <Button type="submit" disabled={reopen.isPending || !note.trim()}>
              {t("requests.detail.actions.reopenSend")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({
  open,
  onOpenChange,
  request,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: RequestDetail;
  onDone: () => Promise<void>;
}) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const formId = useId();
  const [note, setNote] = useState("");
  useEffect(() => {
    if (open) setNote("");
  }, [open]);
  const cancel = useMutation({
    mutationFn: () => requestsApi.cancel(request.id, note.trim() || null),
    onSuccess: async (result) => {
      await onDone();
      pushToast({
        title: result.openTaskCount > 0
          ? t("requests.detail.actions.cancelledWithTasks", { count: result.openTaskCount })
          : t("requests.detail.actions.cancelled"),
        tone: "success",
      });
      onOpenChange(false);
    },
    onError: (error) => pushToast({ title: t("requests.detail.actions.error"), body: error instanceof Error ? error.message : undefined, tone: "error" }),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("requests.detail.actions.cancelTitle")}</DialogTitle>
          <DialogDescription>{t("requests.detail.actions.cancelText")}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            cancel.mutate();
          }}
        >
          {request.progress.open > 0 ? (
            <p className="rounded-lg bg-muted p-3 text-sm text-foreground">
              {t("requests.detail.actions.cancelOpenTasks", { count: request.progress.open })}
            </p>
          ) : null}
          <Label htmlFor={`${formId}-note`}>{t("requests.detail.actions.cancelNote")}</Label>
          <Textarea id={`${formId}-note`} value={note} rows={3} onChange={(event) => setNote(event.target.value)} />
          <div className="flex items-center justify-between gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t("requests.detail.actions.keep")}
            </Button>
            <Button type="submit" variant="destructive" disabled={cancel.isPending}>
              {t("requests.detail.actions.cancelConfirm")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
