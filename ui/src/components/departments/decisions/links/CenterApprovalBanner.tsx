import { Landmark } from "lucide-react";
import type { Agent, Approval } from "@paperclipai/shared";
import { useForkTranslation } from "../../../../i18n";
import { cn } from "../../../../lib/utils";
import { ApprovalCard } from "../../../ApprovalCard";
import { approvalPageHintKey } from "../decision-card-model";
import { CenterDecisionLink } from "./CenterDecisionLink";
import { approvalAnswerPlace, approvalCenterPath, approvalPagePath, type ApprovalAnswerPlace } from "./decision-link-model";

/**
 * "Bu onay Karar merkezinde cevaplanır" with the link to its page there
 * (fork, UI tour B6). `compact` leaves out the explanation.
 */
export function CenterApprovalBanner({
  approvalId,
  compact = false,
  className,
}: {
  approvalId: string;
  compact?: boolean;
  className?: string;
}) {
  const { t } = useForkTranslation();
  return (
    <section
      aria-label={t("decisionLinks.approval.bannerTitle")}
      data-testid="center-approval-banner"
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-2">
        <Landmark aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{t("decisionLinks.approval.bannerTitle")}</p>
          {compact ? null : <p className="text-xs text-muted-foreground">{t("decisionLinks.approval.bannerText")}</p>}
        </div>
      </div>
      <CenterDecisionLink
        to={approvalCenterPath(approvalId)}
        label={t("decisionLinks.openInCenter")}
        variant={compact ? "outline" : "default"}
        className="shrink-0 self-start sm:self-auto"
      />
    </section>
  );
}

/**
 * An approval the Karar merkezi sends to its own page (a hire's runner, a
 * strategy's text, a budget stop): why, in the center's own words, and
 * "Onay sayfasında aç".
 */
export function ApprovalPageBanner({ approvalId, approvalType }: { approvalId: string; approvalType: string }) {
  const { t } = useForkTranslation();
  const hint = t(approvalPageHintKey(approvalType));
  return (
    <section
      aria-label={hint}
      data-testid="approval-page-banner"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-2">
        <Landmark aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 text-sm text-foreground">{hint}</p>
      </div>
      <CenterDecisionLink
        to={approvalPagePath(approvalId)}
        label={t("decisionCenter.card.openApproval")}
        variant="outline"
        className="shrink-0 self-start sm:self-auto"
      />
    </section>
  );
}

/**
 * An approvals-page card for a pending approval while the rule is on: the card
 * without answer buttons, then where it is answered (the Karar merkezi, or its
 * own approval page).
 */
export function CenterApprovalCard({ approval, requesterAgent }: { approval: Approval; requesterAgent: Agent | null }) {
  const place = approvalAnswerPlace(approval) ?? "center";
  return (
    <div className="flex flex-col gap-2" data-testid="center-approval-card" data-answer-place={place}>
      <ApprovalCard approval={approval} requesterAgent={requesterAgent} detailLink={approvalPagePath(approval.id)} />
      {place === "center" ? (
        <CenterApprovalBanner approvalId={approval.id} compact />
      ) : (
        <ApprovalPageBanner approvalId={approval.id} approvalType={approval.type} />
      )}
    </div>
  );
}

/**
 * An inbox approval row's link, in place of Approve and Reject: "Karar
 * merkezinde aç" for a board approval, "Onay sayfasında aç" for the types the
 * center sends to their own page.
 */
export function InboxApprovalCenterLink({ approvalId, place = "center" }: { approvalId: string; place?: ApprovalAnswerPlace }) {
  const { t } = useForkTranslation();
  return (
    <div className="mt-2 flex sm:justify-end" data-testid="inbox-approval-center-link" data-answer-place={place}>
      {place === "center" ? (
        <CenterDecisionLink to={approvalCenterPath(approvalId)} label={t("decisionLinks.openInCenter")} variant="outline" />
      ) : (
        <CenterDecisionLink to={approvalPagePath(approvalId)} label={t("decisionCenter.card.openApproval")} variant="outline" />
      )}
    </div>
  );
}
