import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DecisionCenterItem } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { approvalsApi } from "../../api/approvals";
import { departmentsApi } from "../../api/departments";
import { issuesApi } from "../../api/issues";
import { useToastActions } from "../../context/ToastContext";
import { useForkTranslation } from "../../i18n";
import { ToneChip } from "./creative/CreativeChips";
import { RoomChip } from "./RoomChip";

/**
 * `reject` is a plain no ("Reddet"), with a note only when the card asks for
 * a reason; `change` is "no, change it and ask again" ("Değiştir…") with a note.
 */
type DecisionAction = { type: "approve" } | { type: "reject"; note?: string } | { type: "change"; note: string };

/** Which note box is open: the reason a card requires for "Reddet", or the "Değiştir…" note. */
type NoteMode = "reject" | "change";

/** How the person answered a card; the server records the same outcome. */
export type DecisionAnswerOutcome = "approved" | "rejected" | "changes_requested";

export function outcomeOfAction(action: { type: DecisionAction["type"] }): DecisionAnswerOutcome {
  if (action.type === "approve") return "approved";
  return action.type === "change" ? "changes_requested" : "rejected";
}

/** The words for an answer, the same on the card, the toast and the creative version. */
export const DECISION_OUTCOME_LABEL_KEYS: Record<DecisionAnswerOutcome, string> = {
  approved: "decisionCenter.decidedApproved",
  rejected: "decisionCenter.decidedRejected",
  changes_requested: "decisionCenter.decidedChangesRequested",
};

/** Status hue (an existing CSS variable) an answer is shown in. */
export const DECISION_OUTCOME_TONES: Record<DecisionAnswerOutcome, string> = {
  approved: "--status-task-done",
  rejected: "--status-task-blocked",
  changes_requested: "--status-task-in_progress",
};

/** Card kinds the decision center can answer in place; the rest open the task. */
export function canAnswerInPlace(item: DecisionCenterItem) {
  if (!item.isMine) return false;
  if (item.subjectKind === "approval") return true;
  return item.kind === "request_confirmation" && Boolean(item.issue?.id);
}

export function formatDeadline(iso: string, language: string, now = new Date()) {
  const date = new Date(iso);
  const locale = language === "tr" ? "tr-TR" : "en-US";
  const sameDay = date.toDateString() === now.toDateString();
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
  if (sameDay) return time;
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(date);
  return `${day} ${time}`;
}

interface DecisionCenterCardProps {
  item: DecisionCenterItem;
  /** Called after the server accepted the answer, before the list refreshes. */
  onAnswered?: (item: DecisionCenterItem, outcome: DecisionAnswerOutcome) => void;
}

export function DecisionCenterCard({ item, onAnswered }: DecisionCenterCardProps) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const [noteMode, setNoteMode] = useState<NoteMode | null>(null);
  const [note, setNote] = useState("");
  /** The answer just given here; the card shows it until the list drops the card. */
  const [answered, setAnswered] = useState<DecisionAnswerOutcome | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);

  /** "Değiştir…" (or "Reddet" on a card that needs a reason) opens the note box with the cursor in it. */
  useEffect(() => {
    if (noteMode) noteRef.current?.focus();
  }, [noteMode]);

  const card = item.card;
  const question = card?.question ?? item.title ?? item.summary ?? "";
  const answerable = canAnswerInPlace(item);
  const overdue = item.deadlineAt ? new Date(item.deadlineAt).getTime() < Date.now() : false;
  const deciderNames = item.deciders.map((person) => person.name ?? "—").join(", ");
  const issueHref = item.issue ? `/issues/${item.issue.identifier ?? item.issue.id}` : null;
  const payloadLabel = (key: "acceptLabel" | "rejectLabel") => {
    const value = item.subjectKind === "interaction" ? item.payload[key] : null;
    return typeof value === "string" && value.trim().length > 0 ? value : null;
  };
  const approveLabel = payloadLabel("acceptLabel") ?? t("common.approve");
  const rejectLabel = payloadLabel("rejectLabel") ?? t("common.reject");
  /** Upstream refuses a "no" without a reason on such a card (422), so "Reddet" asks for one first. */
  const rejectNeedsNote = item.subjectKind === "interaction" && item.payload.rejectRequiresReason === true;

  const answer = useMutation({
    mutationFn: async (action: DecisionAction) => {
      if (item.subjectKind === "approval") {
        if (action.type === "approve") return approvalsApi.approve(item.subjectId);
        if (action.type === "reject") return approvalsApi.reject(item.subjectId);
        return approvalsApi.requestRevision(item.subjectId, action.note);
      }
      const issueId = item.issue?.id;
      if (!issueId) throw new Error("missing task");
      if (action.type === "approve") return issuesApi.acceptInteraction(issueId, item.subjectId);
      // "Değiştir…" carries the marker, so the server keeps it apart from a plain "Reddet".
      return departmentsApi.rejectDecision(issueId, item.subjectId, {
        reason: action.note ?? null,
        changesRequested: action.type === "change",
      });
    },
    onSuccess: async (_result, action) => {
      const outcome = outcomeOfAction(action);
      setAnswered(outcome);
      onAnswered?.(item, outcome);
      pushToast({ title: t(DECISION_OUTCOME_LABEL_KEYS[outcome]), body: question, tone: "success" });
      setNoteMode(null);
      setNote("");
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ title: t("decisionCenter.actionError", { message }), tone: "error" });
    },
  });

  return (
    <article className="flex flex-col gap-3 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {item.department ? (
          <RoomChip
            name={item.department.name}
            color={item.department.color}
            suffix={item.category ? t(`categories.${item.category}`) : null}
          />
        ) : (
          <span className="rounded-full bg-muted px-2 py-0.5 font-medium">{t("decisionCenter.unrouted")}</span>
        )}
        {item.urgency === "urgent" ? (
          <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-semibold text-destructive">
            {t("common.urgent")}
          </span>
        ) : null}
        {item.escalated ? (
          <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">
            {t("decisionCenter.escalated")}
          </span>
        ) : null}
        {item.deadlineAt ? (
          <span className={overdue ? "font-medium text-destructive" : undefined}>
            {overdue
              ? t("decisionCenter.overdue")
              : t("decisionCenter.deadline", { time: formatDeadline(item.deadlineAt, i18n.language) })}
          </span>
        ) : null}
      </div>

      <h2 className="text-lg font-semibold leading-snug text-foreground">{question}</h2>

      {card ? (
        <dl className="flex flex-col gap-1.5 text-sm leading-relaxed">
          {(
            [
              ["what", card.what],
              ["why", card.why],
              ["ifYes", card.ifYes],
              ["ifNo", card.ifNo],
            ] as const
          ).map(([key, value]) => (
            <div key={key} className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
              <dt className="shrink-0 text-muted-foreground sm:w-28">{t(`decisionCenter.labels.${key}`)}</dt>
              <dd className="min-w-0 text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      ) : item.summary && item.summary !== question ? (
        <p className="text-sm leading-relaxed text-foreground">{item.summary}</p>
      ) : null}

      {answered ? (
        <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <ToneChip tone={DECISION_OUTCOME_TONES[answered]} className="font-semibold">
            {t(DECISION_OUTCOME_LABEL_KEYS[answered])}
          </ToneChip>
          {t("decisionCenter.answeredNote")}
        </p>
      ) : answerable ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="lg"
              disabled={answer.isPending}
              onClick={() => answer.mutate({ type: "approve" })}
            >
              {approveLabel}
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              aria-expanded={rejectNeedsNote ? noteMode === "reject" : undefined}
              disabled={answer.isPending}
              onClick={() =>
                rejectNeedsNote
                  ? setNoteMode((current) => (current === "reject" ? null : "reject"))
                  : answer.mutate({ type: "reject" })
              }
            >
              {rejectLabel}
            </Button>
            <Button
              type="button"
              size="lg"
              variant="ghost"
              aria-expanded={noteMode === "change"}
              disabled={answer.isPending}
              onClick={() => setNoteMode((current) => (current === "change" ? null : "change"))}
            >
              {t("common.change")}
            </Button>
          </div>
          {noteMode ? (
            <div className="flex max-w-xl flex-col gap-2">
              <label className="text-xs text-muted-foreground" htmlFor={`decision-note-${item.subjectId}`}>
                {noteMode === "reject"
                  ? t("decisionCenter.rejectNoteLabel", { label: rejectLabel })
                  : t("decisionCenter.notePlaceholder")}
              </label>
              <Textarea
                id={`decision-note-${item.subjectId}`}
                ref={noteRef}
                value={note}
                rows={3}
                onChange={(event) => setNote(event.target.value)}
              />
              <div className="flex items-center justify-between gap-2">
                <Button type="button" variant="ghost" onClick={() => setNoteMode(null)}>
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  disabled={answer.isPending || note.trim().length === 0}
                  onClick={() =>
                    answer.mutate(
                      noteMode === "reject" ? { type: "reject", note: note.trim() } : { type: "change", note: note.trim() },
                    )
                  }
                >
                  {noteMode === "reject" ? rejectLabel : t("common.sendNote")}
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      ) : issueHref ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {item.isMine ? (
            <Button asChild size="lg">
              <Link to={issueHref}>{t("decisionCenter.openInTask")}</Link>
            </Button>
          ) : (
            <span className="text-muted-foreground">{t("decisionCenter.notMine")}</span>
          )}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
        {item.createdByAgent ? (
          <span>{t("decisionCenter.preparedBy", { agent: item.createdByAgent.name })}</span>
        ) : null}
        <span>
          {t("decisionCenter.deciders", {
            names: deciderNames.length > 0 ? deciderNames : t("decisionCenter.noDeciders"),
          })}
        </span>
        {issueHref ? (
          <Link to={issueHref} className="font-medium text-foreground underline-offset-4 hover:underline">
            {t("common.openTask")}
            {item.issue?.identifier ? ` · ${item.issue.identifier}` : ""}
          </Link>
        ) : null}
      </div>

      {card?.technicalDetails ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t("common.details")}</summary>
          <p className="mt-2 whitespace-pre-line leading-relaxed">{card.technicalDetails}</p>
        </details>
      ) : null}
    </article>
  );
}
