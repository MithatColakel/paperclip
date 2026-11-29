import type { DecisionCenterResponse, DepartmentsResponse, IssueThreadInteraction } from "@paperclipai/shared";
// Fork (decision detail, UI tour B4).
import type { DecisionDetail, DecisionSubjectKind } from "@paperclipai/shared";
// Fork (UI tour B5): the decisions a person gave and what happened since.
import type { DecisionHistoryResponse } from "@paperclipai/shared";
// Fork (Kararlarım): one person's decisions in every company they belong to.
import type { MyDecisionCountsResponse, MyDecisionsResponse } from "@paperclipai/shared";
import { api } from "./client";

export type DecisionCenterView = "mine" | "all";

/**
 * Rooms (departments) and the decision center (fork). Server routes live in
 * `server/src/routes/departments.ts`.
 */
export const departmentsApi = {
  // Fork (Kararlarım), server routes in `server/src/routes/my-decisions.ts`: the light count the menus read
  // once a minute, and the whole list (another person's, read-only, for owners: `forUserId`).
  myDecisionCounts: () => api.get<MyDecisionCountsResponse>("/me/decisions/counts"),
  myDecisions: (forUserId?: string | null) =>
    api.get<MyDecisionsResponse>(`/me/decisions${forUserId ? `?for=${encodeURIComponent(forUserId)}` : ""}`),
  list: (companyId: string) =>
    api.get<DepartmentsResponse>(`/companies/${encodeURIComponent(companyId)}/departments`),
  // Fork (final review): `issueId` reads one task's open questions only (the task page's notice).
  decisionCenter: (companyId: string, view: DecisionCenterView, options: { issueId?: string } = {}) =>
    api.get<DecisionCenterResponse>(
      `/companies/${encodeURIComponent(companyId)}/decision-center?view=${view}${
        options.issueId ? `&issueId=${encodeURIComponent(options.issueId)}` : ""
      }`,
    ),
  // Fork (UI tour B5): the decisions the signed-in person gave in the last `days` days (1–90) and what happened since.
  // Query keys: `decisionHistoryKeys` in components/departments/decisions/decision-history-model.ts.
  decisionHistory: (companyId: string, days: number) =>
    api.get<DecisionHistoryResponse>(
      `/companies/${encodeURIComponent(companyId)}/decision-center?view=history&days=${encodeURIComponent(String(days))}`,
    ),
  // Fork (decision detail, UI tour B4): one decision, open or answered, with its context.
  // Query keys: `decisionDetailKeys` in components/departments/decisions/detail/decision-detail-model.ts.
  decisionDetail: (companyId: string, subjectKind: DecisionSubjectKind, subjectId: string) =>
    api.get<DecisionDetail>(
      `/companies/${encodeURIComponent(companyId)}/decision-center/items/${encodeURIComponent(subjectKind)}/${encodeURIComponent(subjectId)}`,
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
