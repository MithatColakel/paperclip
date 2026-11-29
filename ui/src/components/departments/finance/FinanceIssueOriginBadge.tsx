import { ChartLine } from "lucide-react";
import type { BuiltInIssueOriginKind } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { FinancePill } from "./FinanceBits";

/**
 * Issue origin kinds of the tasks Finans opens itself: the device setup task and the re-check task (the origin id is
 * the device setup id, doc/business-finance.md §7.4), and the unassigned host task of a finance decision card (the
 * origin id is the decision link id, §10.1), all in `ISSUE_ORIGIN_KINDS`.
 */
export const FINANCE_ISSUE_ORIGIN_KINDS = [
  "business_finance_device_setup",
  "business_finance_device_recheck",
  "business_finance_card",
] as const satisfies readonly BuiltInIssueOriginKind[];
export type FinanceIssueOriginKind = (typeof FINANCE_ISSUE_ORIGIN_KINDS)[number];

export function isFinanceIssueOriginKind(kind: string | null | undefined): kind is FinanceIssueOriginKind {
  return typeof kind === "string" && (FINANCE_ISSUE_ORIGIN_KINDS as readonly string[]).includes(kind);
}

/**
 * Fork slot for the task page header, next to the upstream Routine and Watchdog badges: names the Finans task a task
 * came from ("Finans kurulumu", "Finans kontrolü", "Finans kararı"). Renders nothing for every other origin.
 */
export function FinanceIssueOriginBadge({ originKind }: { originKind: string | null | undefined }) {
  const { t } = useForkTranslation();
  if (!isFinanceIssueOriginKind(originKind)) return null;
  // A card's host task comes from a decision card, not from Kaynaklar: it says where the card is answered.
  const title = originKind === "business_finance_card" ? t("finance.issueOrigin.cardTitle") : t("finance.issueOrigin.title");
  return (
    <FinancePill tone="neutral" title={title} data-finance-origin={originKind}>
      <ChartLine className="h-3 w-3" aria-hidden="true" />
      {t(`finance.issueOrigin.${originKind}`)}
    </FinancePill>
  );
}
