import { useId } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import type { MyDecisionItem } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
import { CompanyPatternIcon } from "../../CompanyPatternIcon";
import { ToneChip } from "../creative/CreativeChips";
import {
  DECISION_ENDING_LABEL_KEYS,
  DECISION_ENDING_TONES,
  formatDeadline,
  outcomeOfAction,
  type DecisionCardEnding,
} from "../DecisionCenterCard";
import { RoomChip } from "../RoomChip";
import { ButtonMeaningLine } from "./ButtonMeaningLine";
import { sendDecisionAnswer, type DecisionAction } from "./decision-answer";
import {
  answerModeOf,
  buttonMeaningOf,
  decisionQuestion,
  payloadButtonWord,
  pressedOwnWordOf,
  summaryPreview,
} from "./decision-card-model";
import {
  companyDecisionDetailPath,
  companyTaskPath,
  isQuickDecision,
  urgencyRank,
  waitedFor,
} from "./my-decisions-model";

/** The company a row belongs to, as the company list knows it. */
export interface MyDecisionRowCompany {
  id: string;
  name: string;
  issuePrefix: string;
  logoUrl?: string | null;
}

interface MyDecisionRowProps {
  item: MyDecisionItem;
  company: MyDecisionRowCompany;
  /** The one-list view names each row's company. */
  showCompany: boolean;
  /** Another person's list (owners): no answers here. */
  readOnly: boolean;
  /** How the person answered it here, while the list still shows it. */
  ending: DecisionCardEnding | null;
  onAnswered: (item: MyDecisionItem, ending: DecisionCardEnding) => void;
  expanded: boolean;
  onToggle: () => void;
  now: Date;
}

/**
 * Fork (Kararlarım): one waiting decision on the cross-company list. A plain
 * yes or no is answered here, through the decision's own company (the answer
 * routes are not company-prefixed); everything else, and every card of
 * someone else's list, opens in its company's Karar merkezi.
 */
export function MyDecisionRow({
  item,
  company,
  showCompany,
  readOnly,
  ending,
  onAnswered,
  expanded,
  onToggle,
  now,
}: MyDecisionRowProps) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const questionId = useId();
  const detailsId = useId();
  const meaningId = useId();

  const question = decisionQuestion(item, t);
  const quick = !readOnly && isQuickDecision(item, question);
  const mode = answerModeOf(item);
  const fullCardHref = companyDecisionDetailPath(company.issuePrefix, item);
  const taskHref = companyTaskPath(company.issuePrefix, item);
  const rank = urgencyRank(item, now);
  const waited = waitedFor(item.createdAt, now);
  const payloadLabel = (key: "acceptLabel" | "rejectLabel") =>
    item.subjectKind === "interaction" ? payloadButtonWord(item.payload, key, t, item.designCard === true) : null;
  const approveLabel = payloadLabel("acceptLabel") ?? t("common.approve");
  const rejectLabel = payloadLabel("rejectLabel") ?? t("common.reject");
  const usualWords = { accept: t("common.approve"), reject: t("common.reject") };
  const buttonMeaning = quick ? buttonMeaningOf(item, usualWords) : null;
  /** How an ending reads on the row and in the toast: with the agent's own word that was pressed (UX list E4). */
  const endingLabel = (outcome: DecisionCardEnding) => {
    const label = t(DECISION_ENDING_LABEL_KEYS[outcome]);
    const pressed = pressedOwnWordOf(buttonMeaning, outcome, usualWords);
    return pressed ? t("decisionCenter.card.answeredWith", { outcome: label, label: pressed }) : label;
  };
  const card = item.card;
  const preview = card ? null : summaryPreview(item, question, Number.POSITIVE_INFINITY);

  const answer = useMutation({
    mutationFn: (action: DecisionAction) => sendDecisionAnswer(item, action),
    onSuccess: async (_result, action) => {
      const outcome = outcomeOfAction(action);
      onAnswered(item, outcome);
      pushToast({
        title: t("myDecisions.toast.answered", { outcome: endingLabel(outcome), company: company.name }),
        body: question,
        tone: "success",
      });
      // Every company's Karar merkezi count and this list refresh ("departments" covers both).
      await queryClient.invalidateQueries({ queryKey: ["departments"] });
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      pushToast({ title: t("decisionCenter.actionError", { message }), tone: "error" });
    },
  });
  const busy = answer.isPending;

  const rows = card
    ? ([
        ["what", card.what],
        ["why", card.why],
        ["ifYes", card.ifYes],
        ["ifNo", card.ifNo],
      ] as const)
    : [];

  if (ending) {
    return (
      <li
        data-my-decision={`${item.subjectKind}:${item.subjectId}`}
        className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3 text-sm first:border-t-0"
      >
        <p role="status" className="flex min-w-0 flex-wrap items-center gap-2">
          <ToneChip tone={DECISION_ENDING_TONES[ending]} className="status-chip-strong max-w-full break-words font-semibold">
            {endingLabel(ending)}
          </ToneChip>
          <span className="min-w-0 break-words text-foreground">{question}</span>
          <span className="text-xs text-muted-foreground">{t("myDecisions.row.savedTo", { company: company.name })}</span>
        </p>
      </li>
    );
  }

  return (
    <li
      data-my-decision={`${item.subjectKind}:${item.subjectId}`}
      className={cn("flex flex-col gap-2.5 border-t border-border px-4 py-3.5 first:border-t-0", expanded && "bg-muted/40")}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {showCompany ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background py-0.5 pl-0.5 pr-2 font-medium text-foreground">
            <CompanyPatternIcon
              companyName={company.name}
              logoUrl={company.logoUrl}
              className="size-4 shrink-0 rounded-full text-(length:--text-nano)"
            />
            {company.name}
          </span>
        ) : null}
        {item.department ? (
          <RoomChip
            name={item.department.name}
            color={item.department.color}
            suffix={item.category ? t(`categories.${item.category}`) : null}
          />
        ) : item.category ? (
          <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">{t(`categories.${item.category}`)}</span>
        ) : null}
        {item.urgency === "urgent" ? (
          <span className="rounded-full bg-destructive/10 px-2 py-0.5 font-semibold text-destructive">{t("common.urgent")}</span>
        ) : null}
        {item.deadlineAt ? (
          <span className={cn(rank === 0 && "font-semibold text-destructive", rank === 1 && "font-semibold text-foreground")}>
            {rank === 0
              ? t("decisionCenter.overdue")
              : t("decisionCenter.deadline", { time: formatDeadline(item.deadlineAt, i18n.language, now) })}
          </span>
        ) : null}
        <span>{t(`myDecisions.waited.${waited.unit}`, { count: waited.count })}</span>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-80 flex-col gap-1">
          <button
            type="button"
            id={questionId}
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={onToggle}
            className="min-h-11 rounded-md text-left text-base font-semibold leading-snug text-foreground outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
          >
            {question}
          </button>
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-muted-foreground">
            {item.createdByAgent ? <span>{t("decisionCenter.preparedBy", { agent: item.createdByAgent.name })}</span> : null}
            {taskHref && item.issue ? (
              <Link to={taskHref} className="font-medium text-foreground underline-offset-4 hover:underline">
                {item.issue.identifier ?? t("common.openTask")}
              </Link>
            ) : null}
            {item.waitingTaskCount > 0 ? (
              <span>{t("myDecisions.row.waitingTasks", { count: item.waitingTaskCount })}</span>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {quick ? (
            <>
              <Button
                type="button"
                className="h-11 sm:h-10"
                aria-describedby={buttonMeaning ? `${questionId} ${meaningId}` : questionId}
                disabled={busy}
                onClick={() => answer.mutate({ type: "approve" })}
              >
                <Check aria-hidden="true" />
                {approveLabel}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="h-11 sm:h-10"
                aria-describedby={buttonMeaning ? `${questionId} ${meaningId}` : questionId}
                disabled={busy}
                onClick={() => answer.mutate({ type: "reject" })}
              >
                {rejectLabel}
              </Button>
            </>
          ) : (
            <Button asChild variant="outline" className="h-11 sm:h-10">
              <Link to={fullCardHref} aria-describedby={questionId}>
                {readOnly || mode === "none" ? t("myDecisions.row.openCard") : t("myDecisions.row.open")}
              </Link>
            </Button>
          )}
        </div>
      </div>
      {buttonMeaning ? <ButtonMeaningLine id={meaningId} meaning={buttonMeaning} /> : null}

      <div
        id={detailsId}
        hidden={!expanded}
        className="flex flex-col gap-2 rounded-lg border border-border bg-background px-3.5 py-3 text-sm leading-relaxed"
      >
        {card ? (
          <dl className="flex flex-col gap-1.5">
            {rows.map(([key, value]) => (
              <div key={key} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
                <dt className="shrink-0 text-muted-foreground sm:w-28">{t(`decisionCenter.labels.${key}`)}</dt>
                <dd className="min-w-0 flex-1 break-words text-foreground">{value}</dd>
              </div>
            ))}
          </dl>
        ) : preview ? (
          <p className="whitespace-pre-line break-words text-foreground">{preview.text}</p>
        ) : null}
        {!quick && !readOnly && mode !== "none" ? <p className="text-muted-foreground">{t("myDecisions.row.needsFull")}</p> : null}
        {readOnly ? <p className="text-muted-foreground">{t("myDecisions.row.readOnly")}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-xs text-muted-foreground">
          {readOnly ? <span /> : <span>{t("myDecisions.row.savesTo", { company: company.name })}</span>}
          <Link to={fullCardHref} className="font-medium text-foreground underline-offset-4 hover:underline">
            {t("myDecisions.row.openFull")}
          </Link>
        </div>
      </div>
    </li>
  );
}
