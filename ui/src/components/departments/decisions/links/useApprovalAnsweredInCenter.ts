import { useDecisionsOnlyInCenter } from "../../../../lib/fork-decisions";
import { approvalAnswerPlace, type ApprovalAnswerPlace } from "./decision-link-model";

/**
 * Fork hook for upstream approval rows and lists (UI tour B6): where a pending
 * approval is answered while the company has rooms. A board approval goes to
 * the Karar merkezi; a hire, a strategy, a budget stop and other types to their
 * own approval page. Null (Paperclip's buttons stay) when the rule is off or
 * the approval is not pending.
 */
export function useApprovalAnswerPlace(
  approval: { companyId: string; status: string; type: string } | null | undefined,
): ApprovalAnswerPlace | null {
  const place = approvalAnswerPlace(approval);
  const onlyInCenter = useDecisionsOnlyInCenter(place ? approval?.companyId : null);
  return onlyInCenter ? place : null;
}

/**
 * Fork hook for the approval page (UI tour B6): true when the company has
 * rooms and this approval is a pending board approval, which the Karar merkezi
 * answers in its card. Approval types the center sends to the approval page (a
 * hire, a strategy, a budget stop) keep their buttons there.
 */
export function useApprovalAnsweredInCenter(
  approval: { companyId: string; status: string; type: string } | null | undefined,
): boolean {
  return useApprovalAnswerPlace(approval) === "center";
}
