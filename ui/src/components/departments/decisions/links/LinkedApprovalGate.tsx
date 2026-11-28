import { cloneElement, type ComponentProps, type ReactElement } from "react";
import type { ApprovalCard } from "../../../ApprovalCard";
import { ApprovalPageBanner, CenterApprovalBanner } from "./CenterApprovalBanner";
import { useApprovalAnswerPlace } from "./useApprovalAnsweredInCenter";

type ApprovalCardElement = ReactElement<ComponentProps<typeof ApprovalCard>>;

/**
 * Fork component for an upstream approval card (UI tour B6), the task page's
 * linked approvals: with the rule on, a pending approval keeps its card
 * without Approve / Reject (`children`, Paperclip's ApprovalCard, cloned
 * without its two answer callbacks) and says where it is answered, as the
 * Inbox approval rows do: a board approval in the Karar merkezi, a hire, a
 * strategy, a budget stop and other types on their own approval page.
 * `children` as it is while the rule is off, the company has no rooms, or the
 * approval is not pending.
 */
export function LinkedApprovalGate({
  approval,
  children,
}: {
  approval: { id: string; companyId: string; status: string; type: string };
  children: ApprovalCardElement;
}) {
  const place = useApprovalAnswerPlace(approval);
  if (!place) return children;
  return (
    <div className="flex flex-col gap-2" data-testid="linked-approval-gate" data-answer-place={place}>
      {cloneElement(children, { onApprove: undefined, onReject: undefined })}
      {place === "center" ? (
        <CenterApprovalBanner approvalId={approval.id} compact />
      ) : (
        <ApprovalPageBanner approvalId={approval.id} approvalType={approval.type} />
      )}
    </div>
  );
}
