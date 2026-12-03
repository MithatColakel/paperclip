import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, ShieldCheck } from "lucide-react";
import type { DecisionCenterItem } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useCompany } from "../../context/CompanyContext";
import { useToastActions } from "../../context/ToastContext";
import { useForkTranslation } from "../../i18n";
import { ToneChip } from "./creative/CreativeChips";
import {
  NO_KEYBOARD_ACTIONS,
  answerModeOf,
  approvalPageHintKey,
  buttonMeaningOf,
  canAnswerInPlace,
  confirmationExtrasOf,
  decisionQuestion,
  keyboardActionsOf,
  payloadButtonWord,
  pressedOwnWordOf,
  rejectNeedsNote,
  summaryPreview,
  type DecisionKeyboardActions,
} from "./decisions/decision-card-model";
import { decisionDetailPath } from "./decisions/decision-list-model";
import type { PendingAnswer } from "./decisions/decision-shortcuts";
import { ButtonMeaningLine } from "./decisions/ButtonMeaningLine";
import { ConfirmationDetails } from "./decisions/ConfirmationDetails";
import { DecisionInteractionAnswer, type InteractionAnswerOutcome } from "./decisions/DecisionInteractionAnswer";
import { DecisionMedia } from "./decisions/DecisionMedia";
import { RoomChip } from "./RoomChip";
// Fork (design fix): a design card names its intent, says what a "no" does and always asks for a reason.
import { DesignRejectHint } from "./designs/DesignRejectHint";
import { designIntentKey } from "./designs/design-model";
// Fork (Kararlarım): the answer itself is sent by `sendDecisionAnswer`, shared with the cross-company list.
import { sendDecisionAnswer, type DecisionAction } from "./decisions/decision-answer";
// Fork (finance): a finance card's money block (doc/business-finance.md §10.7).
import { FinanceDecisionBlock } from "./finance/FinanceDecisionBlock";
import { financeDecisionInteractionId } from "./finance/budget-model";
import { financeCardForOwners } from "./finance/history-model";

export { canAnswerInPlace };


/** Which note box is open: the reason a card requires for "Reddet", or the "Değiştir…" note. */
type NoteMode = "reject" | "change";

/**
 * How the person answered a card; the server records the same outcome.
 * `answered` is a reply without a plain yes or no, given with Paperclip's own
 * controls (a question's answers, item verdicts).
 */
export type DecisionAnswerOutcome = "approved" | "rejected" | "changes_requested" | "answered";

export function outcomeOfAction(action: { type: DecisionAction["type"] }): DecisionAnswerOutcome {
  if (action.type === "approve") return "approved";
  return action.type === "change" ? "changes_requested" : "rejected";
}

/** The words for an answer, the same on the card, the toast and the creative version. */
export const DECISION_OUTCOME_LABEL_KEYS: Record<DecisionAnswerOutcome, string> = {
  approved: "decisionCenter.decidedApproved",
  rejected: "decisionCenter.decidedRejected",
  changes_requested: "decisionCenter.decidedChangesRequested",
  answered: "decisionCenter.decidedAnswered",
};

/** Status hue (an existing CSS variable) an answer is shown in. */
export const DECISION_OUTCOME_TONES: Record<DecisionAnswerOutcome, string> = {
  approved: "--status-task-done",
  rejected: "--status-task-blocked",
  changes_requested: "--status-task-in_progress",
  answered: "--status-task-in_review",
};

/**
 * How a card ended where it is shown: an answer, or a question the person
 * cancelled with Paperclip's own controls ("Cancel question"), which is not an answer.
 */
export type DecisionCardEnding = DecisionAnswerOutcome | "cancelled";

/** The words for every ending: the answers and "İptal edildi" (also the "Verdiğim kararlar" outcome chips). */
export const DECISION_ENDING_LABEL_KEYS: Record<DecisionCardEnding, string> = {
  ...DECISION_OUTCOME_LABEL_KEYS,
  cancelled: "decisionCenter.decidedCancelled",
};

/** Status hue of every ending. */
export const DECISION_ENDING_TONES: Record<DecisionCardEnding, string> = {
  ...DECISION_OUTCOME_TONES,
  cancelled: "--status-task-cancelled",
};

const ENDING_LABEL_KEYS = DECISION_ENDING_LABEL_KEYS;
const ENDING_TONES = DECISION_ENDING_TONES;

export function formatDeadline(iso: string, language: string, now = new Date()) {
  const date = new Date(iso);
  const locale = language === "tr" ? "tr-TR" : "en-US";
  const sameDay = date.toDateString() === now.toDateString();
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
  if (sameDay) return time;
  const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(date);
  return `${day} ${time}`;
}

/** What the decision list (keyboard) may ask of a card. */
export interface DecisionCardHandle {
  /** What A, R and D may do now: nothing once the card is answered or while an answer is on its way. */
  keyboardActions(): DecisionKeyboardActions;
  /** Sends the confirmed answer (A or R twice, or Enter). */
  answer(kind: PendingAnswer): void;
  /** Opens the "Değiştir…" note, or the reason box of a card whose "Reddet" needs one. */
  openNote(mode: NoteMode): void;
  /** Moves the keyboard focus to the card and scrolls it into view. */
  focus(): void;
}

interface DecisionCenterCardProps {
  item: DecisionCenterItem;
  /** Called after the server accepted the answer (or the question's cancellation), before the list refreshes. */
  onAnswered?: (item: DecisionCenterItem, outcome: DecisionCardEnding) => void;
  /** The list's keyboard focus (J / K) is on this card: it shows a ring. */
  focused?: boolean;
  /** The list asked (A or R) to confirm this answer first. */
  pendingAnswer?: PendingAnswer | null;
  onConfirmAnswer?: () => void;
  onCancelAnswer?: () => void;
  /**
   * The focus moved into the card (a click or Tab), so the list's shortcuts act on it.
   * `fromKeyboard` is true when the browser shows a focus ring for it (Tab, not a click).
   */
  onFocusWithin?: (fromKeyboard: boolean) => void;
  ref?: Ref<DecisionCardHandle>;
  /**
   * Links to the decision's own page ("Ayrıntı", and "Tamamını gör" on an old
   * card). Off on that page itself: an old card then shows its whole text.
   */
  showDetailLink?: boolean;
  /** The card's folded "Teknik ayrıntı". Off where the page shows the technical part itself (the decision's page). */
  showTechnicalDetails?: boolean;
  /**
   * The company has no rooms (UI tour A3): every card goes to the owners, so the
   * card names no room ("Odaya yönlenmemiş" would say nothing); only its type shows.
   */
  roomless?: boolean;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : false;
}

function isFocusVisible(target: EventTarget): boolean {
  try {
    return target instanceof Element && target.matches(":focus-visible");
  } catch {
    return false;
  }
}

/**
 * One decision card (fork, UI tour B1-B2). In the owner's order: the question,
 * why, what we propose (with its pictures), what happens either way, the
 * answer, then the technical details folded away.
 */
export function DecisionCenterCard({
  item,
  onAnswered,
  focused = false,
  pendingAnswer = null,
  onConfirmAnswer,
  onCancelAnswer,
  onFocusWithin,
  ref,
  showDetailLink = true,
  showTechnicalDetails = true,
  roomless = false,
}: DecisionCenterCardProps) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const { selectedCompanyId } = useCompany();
  const [noteMode, setNoteMode] = useState<NoteMode | null>(null);
  const [note, setNote] = useState("");
  /** The answer just given here; the card shows it until the list drops the card. */
  const [answered, setAnswered] = useState<DecisionCardEnding | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const articleRef = useRef<HTMLElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const headingId = useId();
  const meaningId = useId();
  /** True while the card moves the focus itself: that is not the person clicking into it. */
  const selfFocus = useRef(false);
  const hadPending = useRef(false);

  const focusQuietly = (element: HTMLElement | null, options?: FocusOptions) => {
    if (!element) return;
    selfFocus.current = true;
    try {
      element.focus(options);
    } finally {
      selfFocus.current = false;
    }
  };

  /** "Değiştir…" (or "Reddet" on a card that needs a reason) opens the note box with the cursor in it. */
  useEffect(() => {
    if (noteMode) noteRef.current?.focus();
  }, [noteMode]);

  /**
   * A keyboard answer waits on "Evet, gönder", so Enter does what the question
   * says even when the focus was on another button. When the question closes
   * (Esc) the focus goes back to the card, unless it already moved elsewhere.
   */
  useEffect(() => {
    if (pendingAnswer) {
      hadPending.current = true;
      focusQuietly(confirmRef.current);
      return;
    }
    if (!hadPending.current) return;
    hadPending.current = false;
    const active = typeof document !== "undefined" ? document.activeElement : null;
    if (!active || active === document.body) focusQuietly(articleRef.current, { preventScroll: true });
  }, [pendingAnswer]);

  const card = item.card;
  const question = decisionQuestion(item, t);
  const mode = answerModeOf(item);
  const confirmationExtras = mode === "resolver" ? null : confirmationExtrasOf(item, question);
  const media = item.media ?? [];
  // Fork (finance): budget and connection cards (and, from phase 2, stop cards) may carry a money block.
  const financeInteractionId = financeDecisionInteractionId(item);
  const preview = card ? null : summaryPreview(item, question, showDetailLink ? undefined : Number.POSITIVE_INFINITY);
  const overdue = item.deadlineAt ? new Date(item.deadlineAt).getTime() < Date.now() : false;
  const deciderNames = item.deciders.map((person) => person.name ?? "—").join(", ");
  const issueHref = item.issue ? `/issues/${item.issue.identifier ?? item.issue.id}` : null;
  const detailHref = decisionDetailPath(item);
  // The agent's own words as written; the fork's own stored pair ("Onayla" / "Düzelt") in the viewer's language.
  const payloadLabel = (key: "acceptLabel" | "rejectLabel") =>
    item.subjectKind === "interaction" ? payloadButtonWord(item.payload, key, t, item.designCard === true) : null;
  const approveLabel = payloadLabel("acceptLabel") ?? t("common.approve");
  const rejectLabel = payloadLabel("rejectLabel") ?? t("common.reject");
  const needsReason = rejectNeedsNote(item);
  const designIntentLabelKey = item.designCard ? designIntentKey(item.designIntent) : null;
  const designHintId = `${meaningId}-design`;
  // E2: the agent's own button words ("Submitted" / "Not yet") get one line that says what each one means.
  const usualWords = { accept: t("common.approve"), reject: t("common.reject") };
  const buttonMeaning = buttonMeaningOf(item, usualWords);
  /** How an ending reads on the card and in the toast: with the agent's own word that was pressed, when there is one. */
  const endingLabel = (ending: DecisionCardEnding) => {
    const outcome = t(ENDING_LABEL_KEYS[ending]);
    const pressed = pressedOwnWordOf(buttonMeaning, ending, usualWords);
    return pressed ? t("decisionCenter.card.answeredWith", { outcome, label: pressed }) : outcome;
  };

  const answer = useMutation({
    mutationFn: (action: DecisionAction) => sendDecisionAnswer(item, action),
    onSuccess: async (_result, action) => {
      await finish(outcomeOfAction(action));
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ title: t("decisionCenter.actionError", { message }), tone: "error" });
    },
  });

  async function finish(outcome: DecisionCardEnding) {
    setAnswered(outcome);
    onAnswered?.(item, outcome);
    pushToast({ title: endingLabel(outcome), body: question, tone: outcome === "cancelled" ? "info" : "success" });
    setNoteMode(null);
    setNote("");
    await queryClient.invalidateQueries({ queryKey: ["departments"] });
  }

  /** Paperclip's controls stored a choice: show how the question ended, or only refresh while it still waits. */
  function resolvedInPlace(outcome: InteractionAnswerOutcome | null) {
    if (outcome) void finish(outcome);
    else void queryClient.invalidateQueries({ queryKey: ["departments"] });
  }

  const busy = answer.isPending;
  const canUseButtons = mode === "buttons" && !answered;

  useImperativeHandle(
    ref,
    () => ({
      keyboardActions: () => (canUseButtons && !busy ? keyboardActionsOf(item) : NO_KEYBOARD_ACTIONS),
      answer: (kind) => {
        if (!canUseButtons || busy) return;
        if (kind === "approve") answer.mutate({ type: "approve" });
        else if (!needsReason) answer.mutate({ type: "reject" });
        else setNoteMode("reject");
      },
      openNote: (next) => {
        if (!canUseButtons || busy) return;
        setNoteMode(next);
      },
      focus: () => {
        const element = articleRef.current;
        if (!element) return;
        focusQuietly(element, { preventScroll: true });
        // The card's top (its question) comes into view, also for a card taller than the screen.
        element.scrollIntoView?.({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
      },
    }),
    [answer, busy, canUseButtons, item, needsReason],
  );

  const rows = card
    ? ([
        ["why", card.why],
        ["what", card.what],
        ["ifYes", card.ifYes],
        ["ifNo", card.ifNo],
      ] as const)
    : [];

  return (
    <article
      ref={articleRef}
      tabIndex={-1}
      aria-labelledby={headingId}
      data-decision-card={`${item.subjectKind}:${item.subjectId}`}
      onFocus={(event) => {
        if (!selfFocus.current) onFocusWithin?.(isFocusVisible(event.target));
      }}
      className={cn(
        "flex scroll-mt-24 flex-col gap-3 rounded-xl border border-border bg-card p-5 outline-none",
        focused && "ring-2 ring-ring ring-offset-2 ring-offset-background",
      )}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {item.department ? (
          <RoomChip
            name={item.department.name}
            color={item.department.color}
            suffix={item.category ? t(`categories.${item.category}`) : null}
          />
        ) : roomless ? (
          item.category ? (
            <span className="rounded-full bg-muted px-2 py-0.5 font-medium" data-testid="decision-card-type">
              {t(`categories.${item.category}`)}
            </span>
          ) : null
        ) : financeCardForOwners(item) ? (
          // Fork (finance): a finance card routed to the company's owners names them, not "Odaya yönlenmemiş".
          <RoomChip
            name={t("financeHistory.card.owners")}
            color={null}
            suffix={item.category ? t(`categories.${item.category}`) : null}
            className="font-medium"
          />
        ) : (
          <span className="rounded-full bg-muted px-2 py-0.5 font-medium">{t("decisionCenter.unrouted")}</span>
        )}
        {designIntentLabelKey ? (
          <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground" data-testid="decision-design-intent">
            {t(designIntentLabelKey)}
          </span>
        ) : null}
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

      <h2 id={headingId} className="text-lg font-semibold leading-snug text-foreground">
        {question}
      </h2>
      {item.hireAgentName ? (
        <p className="-mt-1 text-sm text-muted-foreground">{t("decisionCenter.card.hireAgent", { name: item.hireAgentName })}</p>
      ) : null}
      {item.answeringAsOwner && mode !== "none" && !answered ? (
        <p className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm text-foreground">
          <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          {t("decisionCenter.card.asOwner")}
        </p>
      ) : null}

      {card ? (
        <dl className="flex flex-col gap-2 text-sm leading-relaxed">
          {rows.map(([key, value]) => (
            <div key={key} className="flex flex-col gap-0.5 sm:flex-row sm:gap-4">
              <dt className="shrink-0 text-muted-foreground sm:w-32">{t(`decisionCenter.labels.${key}`)}</dt>
              <dd className="flex min-w-0 flex-1 flex-col gap-3 text-foreground">
                <span>{value}</span>
                {key === "what" ? <DecisionMedia media={media} question={question} /> : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <>
          {preview ? (
            <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">
              {preview.text}{" "}
              {preview.clipped && showDetailLink ? (
                <Link to={detailHref} className="font-medium text-foreground underline underline-offset-4">
                  {t("decisionCenter.card.seeAll")}
                </Link>
              ) : null}
            </p>
          ) : null}
          <DecisionMedia media={media} question={question} />
        </>
      )}

      {/* Fork (finance): the numbers frozen when the card opened; nothing when the card has no finance link (404). */}
      {financeInteractionId && selectedCompanyId ? (
        <FinanceDecisionBlock companyId={selectedCompanyId} interactionId={financeInteractionId} />
      ) : null}

      {/* Final review: what a plain confirmation says beyond the card, above its buttons (Paperclip's card shows it in resolver mode). */}
      {confirmationExtras ? <ConfirmationDetails extras={confirmationExtras} /> : null}

      {answered ? (
        <p role="status" className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <ToneChip tone={ENDING_TONES[answered]} className="status-chip-strong max-w-full break-words font-semibold">
            {endingLabel(answered)}
          </ToneChip>
          {t(
            answered === "cancelled"
              ? "decisionCenter.cancelledNote"
              : item.designIntent === "fix" && (answered === "rejected" || answered === "changes_requested")
                ? "decisionCenter.card.designFixRejectedNote"
                : "decisionCenter.answeredNote",
          )}
        </p>
      ) : mode === "buttons" ? (
        <div className="flex flex-col gap-3">
          {pendingAnswer ? (
            <div
              role="alert"
              className="flex flex-col gap-3 rounded-lg border border-border bg-muted p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex flex-col gap-0.5">
                <p className="font-medium text-foreground">
                  {t("decisionCenter.card.confirmAnswer", {
                    label: pendingAnswer === "approve" ? approveLabel : rejectLabel,
                  })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("decisionCenter.card.confirmHint", { key: pendingAnswer === "approve" ? "A" : "R" })}
                </p>
              </div>
              <div className="flex items-center justify-between gap-2 sm:justify-end">
                <Button type="button" variant="ghost" className="h-11 sm:h-9" onClick={onCancelAnswer}>
                  {t("common.cancel")}
                </Button>
                <Button ref={confirmRef} type="button" className="h-11 sm:h-9" disabled={busy} onClick={onConfirmAnswer}>
                  {t("decisionCenter.card.confirmYes")}
                </Button>
              </div>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="lg"
              className="h-11 sm:h-10"
              aria-describedby={buttonMeaning ? meaningId : undefined}
              disabled={busy}
              onClick={() => answer.mutate({ type: "approve" })}
            >
              {approveLabel}
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              className="h-11 sm:h-10"
              aria-describedby={item.designCard ? designHintId : buttonMeaning ? meaningId : undefined}
              aria-expanded={needsReason ? noteMode === "reject" : undefined}
              disabled={busy}
              onClick={() =>
                needsReason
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
              className="h-11 sm:h-10"
              aria-expanded={noteMode === "change"}
              disabled={busy}
              onClick={() => setNoteMode((current) => (current === "change" ? null : "change"))}
            >
              {t("common.change")}
            </Button>
          </div>
          {buttonMeaning ? <ButtonMeaningLine id={meaningId} meaning={buttonMeaning} /> : null}
          {item.designCard ? <DesignRejectHint id={designHintId} intent={item.designIntent} /> : null}
          {noteMode ? (
            <div className="flex max-w-xl flex-col gap-2">
              <label className="text-xs text-muted-foreground" htmlFor={`decision-note-${item.subjectId}`}>
                {noteMode === "reject"
                  ? item.designCard
                    ? t("decisionCenter.card.designReasonLabel")
                    : t("decisionCenter.rejectNoteLabel", { label: rejectLabel })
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
                <Button type="button" variant="ghost" className="h-11 sm:h-10" onClick={() => setNoteMode(null)}>
                  {t("common.cancel")}
                </Button>
                <Button
                  type="button"
                  className="h-11 sm:h-10"
                  disabled={busy || note.trim().length === 0}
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
      ) : mode === "resolver" && item.issue && selectedCompanyId ? (
        <div className="rounded-lg border border-border bg-background p-3">
          <DecisionInteractionAnswer
            companyId={selectedCompanyId}
            issueId={item.issue.id}
            interactionId={item.subjectId}
            onResolved={resolvedInPlace}
          />
        </div>
      ) : mode === "approval_page" ? (
        <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:gap-3">
          <Button asChild size="lg" className="h-11 self-start sm:h-10">
            <Link to={`/approvals/${encodeURIComponent(item.subjectId)}`}>
              {t("decisionCenter.card.openApproval")}
              <ExternalLink aria-hidden="true" />
            </Link>
          </Button>
          <span className="text-muted-foreground">{t(approvalPageHintKey(item.kind))}</span>
        </div>
      ) : mode === "task" && issueHref ? (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Button asChild size="lg" className="h-11 sm:h-10">
            <Link to={issueHref}>{t("decisionCenter.openInTask")}</Link>
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {issueHref ? t("decisionCenter.notMine") : t("decisionCenter.card.notMineNoTask")}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
        {item.createdByAgent ? (
          <span>{t("decisionCenter.preparedBy", { agent: item.createdByAgent.name })}</span>
        ) : null}
        <span>
          {t("decisionCenter.deciders", {
            names: deciderNames.length > 0 ? deciderNames : t("decisionCenter.noDeciders"),
          })}
        </span>
        {showDetailLink ? (
          <Link to={detailHref} className="font-medium text-foreground underline-offset-4 hover:underline">
            {t("decisionCenter.card.detail")}
          </Link>
        ) : null}
        {issueHref ? (
          <Link to={issueHref} className="font-medium text-foreground underline-offset-4 hover:underline">
            {t("common.openTask")}
            {item.issue?.identifier ? ` · ${item.issue.identifier}` : ""}
          </Link>
        ) : null}
      </div>

      {showTechnicalDetails && card?.technicalDetails ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t("common.details")}</summary>
          <p className="mt-2 whitespace-pre-line leading-relaxed">{card.technicalDetails}</p>
        </details>
      ) : null}
    </article>
  );
}
