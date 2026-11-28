import { useId, useState } from "react";
import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import type { DecisionDetail } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { issuesApi } from "../../../../api/issues";
import { useToastActions } from "../../../../context/ToastContext";
import { useForkTranslation } from "../../../../i18n";
import { DetailSection } from "./DetailSection";
import { formatWhen } from "./decision-detail-model";

/**
 * "Yorumlar": the task's newest comments by people (never an agent's message
 * or run output) and "Yorum yaz", which posts a normal task comment.
 */
export function DecisionCommentsSection({ detail, detailKey }: { detail: DecisionDetail; detailKey: QueryKey }) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const fieldId = useId();
  const [draft, setDraft] = useState("");
  const task = detail.origin.task;
  /** Upstream closes such an open question when a person comments on its task. */
  const supersedes = detail.item?.payload?.supersedeOnUserComment === true;

  const send = useMutation({
    mutationFn: (body: string) => issuesApi.addComment(task!.id, body),
    onSuccess: async () => {
      setDraft("");
      pushToast({ title: t("decisionDetail.comments.sent"), tone: "success" });
      await queryClient.invalidateQueries({ queryKey: detailKey });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ title: t("decisionDetail.comments.error", { message }), tone: "error" });
    },
  });

  // A decision without a task has no comments and takes none: one plain sentence says so.
  if (!task) {
    return (
      <DetailSection title={t("decisionDetail.comments.title")}>
        <p className="text-sm text-muted-foreground">{t("decisionDetail.comments.noTask")}</p>
      </DetailSection>
    );
  }

  return (
    <DetailSection
      title={t("decisionDetail.comments.title")}
      subtitle={t("decisionDetail.comments.subtitle")}
      actions={
        <Link
          to={`/issues/${task.identifier ?? task.id}`}
          className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
        >
          {t("decisionDetail.comments.allInTask")}
        </Link>
      }
    >
      {detail.comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("decisionDetail.comments.empty")}</p>
      ) : (
        <ul className="flex flex-col">
          {detail.comments.map((comment) => (
            <li key={comment.id} className="flex flex-col gap-1 border-t border-border py-2.5 text-sm first:border-t-0 first:pt-0">
              <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span className="font-medium text-foreground">
                  {comment.authorName ?? t("decisionDetail.aPerson")}
                </span>
                <time dateTime={comment.createdAt}>{formatWhen(comment.createdAt, i18n.language)}</time>
              </span>
              <p className="whitespace-pre-line break-words leading-relaxed text-foreground">{comment.body}</p>
            </li>
          ))}
        </ul>
      )}

      <form
        className="flex flex-col gap-2 border-t border-border pt-3"
        onSubmit={(event) => {
          event.preventDefault();
          const body = draft.trim();
          if (body.length > 0 && !send.isPending) send.mutate(body);
        }}
      >
        <label htmlFor={fieldId} className="text-sm font-medium text-foreground">
          {t("decisionDetail.comments.label")}
        </label>
        <Textarea
          id={fieldId}
          value={draft}
          rows={3}
          placeholder={t("decisionDetail.comments.placeholder")}
          onChange={(event) => setDraft(event.target.value)}
        />
        {supersedes ? <p className="text-xs text-muted-foreground">{t("decisionDetail.comments.supersedes")}</p> : null}
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            disabled={send.isPending || draft.length === 0}
            onClick={() => setDraft("")}
          >
            {t("decisionDetail.comments.clear")}
          </Button>
          <Button type="submit" className="min-h-11" disabled={send.isPending || draft.trim().length === 0}>
            {t("decisionDetail.comments.send")}
          </Button>
        </div>
      </form>
    </DetailSection>
  );
}
