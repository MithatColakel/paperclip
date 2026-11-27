import type { DecisionCenterResponse, DepartmentsResponse, IssueThreadInteraction } from "@paperclipai/shared";
import { api } from "./client";

export type DecisionCenterView = "mine" | "all";

/**
 * Rooms (departments) and the decision center (fork). Server routes live in
 * `server/src/routes/departments.ts`.
 */
export const departmentsApi = {
  list: (companyId: string) =>
    api.get<DepartmentsResponse>(`/companies/${encodeURIComponent(companyId)}/departments`),
  decisionCenter: (companyId: string, view: DecisionCenterView) =>
    api.get<DecisionCenterResponse>(
      `/companies/${encodeURIComponent(companyId)}/decision-center?view=${view}`,
    ),
  /**
   * Says no to a board question. `changesRequested` is "no, change it and ask
   * again" ("Değiştir…", "Düzeltme iste"): the server records it as the
   * decision's outcome, so it stays apart from a plain no ("Reddet"). The note
   * goes to the agent doing the work.
   */
  rejectDecision: (
    issueId: string,
    interactionId: string,
    input: { reason?: string | null; changesRequested?: boolean } = {},
  ) =>
    api.post<IssueThreadInteraction>(
      `/issues/${encodeURIComponent(issueId)}/interactions/${encodeURIComponent(interactionId)}/reject`,
      {
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.changesRequested ? { decisionChangesRequested: true } : {}),
      },
    ),
};
