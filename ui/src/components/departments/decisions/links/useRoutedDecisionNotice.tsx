import { useEffect, type ReactElement } from "react";
import type { IssueDocument } from "@paperclipai/shared";
import { useDecisionsOnlyInCenter } from "../../../../lib/fork-decisions";
import { TaskChatPlanPreviewCard } from "../../../task-chat/TaskChatPlanPreviewCard";
import {
  centerListMayMissQuestion,
  isCenterQuestionCandidate,
  planTargetOf,
  routedCenterItem,
  routedPlanDocument,
  type QuestionLike,
} from "./decision-link-model";
import { RoutedDecisionNotice, RoutedDecisionNoticeLoading } from "./RoutedDecisionNotice";
import { useCenterDecisionItems } from "./useCenterDecisionItems";

export interface RoutedDecisionQuestion extends QuestionLike {
  companyId: string;
  /** The question's task: the notice reads only that task's open questions from the center. */
  issueId?: string | null;
  payload?: unknown;
}

/** The task page's anchor for its plan document. */
const PLAN_DOCUMENT_HREF = "#document-plan";

/**
 * When this browser first saw each task question, on its own clock, so it can
 * be compared with the list's read time without trusting the server's clock.
 * Shared by every card of the page (the thread row, the composer takeover and
 * the card inside it), so one read after that moment settles the question for
 * all of them. Bounded; the oldest entries go first.
 */
const firstSeenAt = new Map<string, number>();
const FIRST_SEEN_LIMIT = 500;

function firstSeen(questionId: string): number {
  const known = firstSeenAt.get(questionId);
  if (known !== undefined) return known;
  if (firstSeenAt.size >= FIRST_SEEN_LIMIT) {
    const oldest = firstSeenAt.keys().next().value;
    if (oldest !== undefined) firstSeenAt.delete(oldest);
  }
  const now = Date.now();
  firstSeenAt.set(questionId, now);
  return now;
}

/**
 * Fork hook for upstream task threads (UI tour B6). With rooms, a pending
 * question routed to a room renders as a RoutedDecisionNotice ("Karar
 * merkezinde cevapla") instead of its answer controls. Returns null whenever
 * the upstream card should render as today: the switch is off, the company has
 * no rooms, the question is answered, asked of an agent, of a kind the center
 * sends to the task, not routed (a direct chat with an agent, or older than
 * the rooms), or the center list failed to load (answering stays possible).
 *
 * `planDocument` (the thread's plan, when this card may show its preview) puts
 * Paperclip's plan preview above the short notice of a routed plan
 * confirmation, as the thread showed it above the card; otherwise such a
 * notice links to the plan ("Planı gör").
 */
export function useRoutedDecisionNotice(
  question: RoutedDecisionQuestion | null | undefined,
  options: { anchorId?: string; compact?: boolean; planDocument?: IssueDocument | null } = {},
): ReactElement | null {
  const candidate = isCenterQuestionCandidate(question) ? (question as RoutedDecisionQuestion) : null;
  const companyId = candidate?.companyId ?? null;
  const onlyInCenter = useDecisionsOnlyInCenter(companyId);
  // Final review: only this task's open questions, not the company's whole list.
  const center = useCenterDecisionItems(companyId, onlyInCenter, candidate?.issueId ?? null);
  const item = candidate ? routedCenterItem(center.data?.items, candidate.id) : null;
  // Noted on the first sight, before the list is known, so a list read after that moment counts as current.
  const seenAt = candidate ? firstSeen(candidate.id) : 0;
  // A list read before this browser first saw the question may not have it yet: read it once more before deciding.
  const listOlder = Boolean(
    onlyInCenter && candidate && !item && center.data && centerListMayMissQuestion(seenAt, center.dataUpdatedAt),
  );
  const candidateId = candidate?.id ?? null;
  const { refetch } = center;
  useEffect(() => {
    if (!listOlder || !candidateId) return;
    // Joins a read already under way (several cards, or the page's own read) instead of restarting it.
    void refetch({ cancelRefetch: false });
  }, [listOlder, candidateId, refetch]);

  if (!candidate || !onlyInCenter) return null;
  // A routed card stays a notice even when a later background read of the list fails.
  if (item) {
    const planPreview = options.compact ? routedPlanDocument(candidate, options.planDocument) : null;
    const notice = (
      <RoutedDecisionNotice
        item={item}
        anchorId={options.anchorId}
        compact={options.compact}
        planHref={planTargetOf(candidate) && !planPreview ? PLAN_DOCUMENT_HREF : undefined}
      />
    );
    if (!planPreview) return notice;
    return (
      <div className="w-full space-y-2">
        <TaskChatPlanPreviewCard source={{ kind: "saved", document: planPreview }} testId="plan-review-preview" />
        {notice}
      </div>
    );
  }
  if (center.isError) return null;
  // Until that one extra read is back, say the card is loading rather than flash its buttons.
  if (center.isPending || listOlder) {
    return <RoutedDecisionNoticeLoading anchorId={options.anchorId} compact={options.compact} />;
  }
  return null;
}
