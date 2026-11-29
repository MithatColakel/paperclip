import type { DecisionCenterItem } from "@paperclipai/shared";
import { approvalsApi } from "../../../api/approvals";
import { departmentsApi } from "../../../api/departments";
import { issuesApi } from "../../../api/issues";

/**
 * `reject` is a plain no ("Reddet"), with a note only when the card asks for
 * a reason; `change` is "no, change it and ask again" ("Değiştir…") with a note.
 */
export type DecisionAction = { type: "approve" } | { type: "reject"; note?: string } | { type: "change"; note: string };

/**
 * Fork: sends an answer to a decision card (Karar merkezi, Kararlarım). The
 * approval and task routes are not company-prefixed: the server finds the
 * decision's company, checks the person's access there, writes the activity
 * log and records the outcome in that company, whichever company is selected.
 */
export async function sendDecisionAnswer(
  item: Pick<DecisionCenterItem, "subjectKind" | "subjectId" | "issue">,
  action: DecisionAction,
): Promise<unknown> {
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
}
