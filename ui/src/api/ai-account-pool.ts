import type { QueryClient } from "@tanstack/react-query";
import type {
  AgentAiAccountBindingDetail,
  AgentAiAccountBindingSummary,
  AgentCodexFallbackView,
  AiAccountMigrationReport,
  CompanyAiAccountBindingsResponse,
  CompanyAiAccountOrderResponse,
  CompanyAiAccountsResponse,
  CreateMyAiAccount,
  InstanceAiAccountSummary,
  InstanceAiAccountsResponse,
  MyAiAccount,
  MyAiAccountsResponse,
  ReplaceAiAccountCredential,
  SetAgentAiAccount,
  SetAgentAiAccountResponse,
  SetAgentCodexFallback,
  SetCompanyAiAccountOrder,
  UpdateInstanceAiAccount,
  UpdateMyAiAccount,
} from "@paperclipai/shared";
import { queryKeys } from "@/lib/queryKeys";
import { api } from "./client";
import { executionDeviceKeys } from "./execution-devices";

/**
 * Fork: query keys for the Claude account pool. They live here so the upstream
 * `queryKeys.ts` stays untouched; every key starts with `aiAccountPoolKeys.all`.
 */
export const aiAccountPoolKeys = {
  all: ["ai-account-pool"] as const,
  mine: ["ai-account-pool", "me"] as const,
  company: (companyId: string) => ["ai-account-pool", "company", companyId] as const,
  companyAccounts: (companyId: string, agentId?: string | null) =>
    ["ai-account-pool", "company", companyId, "accounts", agentId ?? null] as const,
  bindings: (companyId: string) => ["ai-account-pool", "company", companyId, "bindings"] as const,
  /** Fork (2026-12-02): the company's automatic account order. */
  companyOrder: (companyId: string) => ["ai-account-pool", "company", companyId, "order"] as const,
  agent: (agentId: string) => ["ai-account-pool", "agent", agentId] as const,
  codexFallback: (agentId: string) => ["ai-account-pool", "agent", agentId, "codex-fallback"] as const,
  instanceAccounts: ["ai-account-pool", "instance", "accounts"] as const,
  migration: ["ai-account-pool", "instance", "migration"] as const,
};

const segment = encodeURIComponent;

function withRelease(path: string, release: boolean | undefined): string {
  return release ? `${path}?release=true` : path;
}

function updateInstanceAccount(accountId: string, input: UpdateInstanceAiAccount) {
  return api.patch<InstanceAiAccountSummary>(`/instance/ai-accounts/${segment(accountId)}`, input);
}

/**
 * Fork: the user-owned Claude account pool. Responses carry summaries only,
 * never a credential value.
 */
export const aiAccountPoolApi = {
  // --- My accounts (board users; the owner acts) -------------------------
  listMine: () => api.get<MyAiAccountsResponse>("/me/ai-accounts"),
  /** A pasted value, the caller's own saved Claude connection, or (instance admins) the server's environment token. */
  create: (input: CreateMyAiAccount) => api.post<MyAiAccount>("/me/ai-accounts", input),
  /**
   * Label, plan, e-mail hint; `status` withdraws or resumes; `clearProjectRestriction` lifts a reservation;
   * `usageCapPercent` (1–100, the owner only) sets the usage cap, and null or 100 removes it.
   */
  update: (accountId: string, input: UpdateMyAiAccount) =>
    api.patch<MyAiAccount>(`/me/ai-accounts/${segment(accountId)}`, input),
  replaceCredential: (accountId: string, input: ReplaceAiAccountCredential) =>
    api.put<MyAiAccount>(`/me/ai-accounts/${segment(accountId)}/credential`, input),
  clearLimit: (accountId: string) =>
    api.post<MyAiAccount>(`/me/ai-accounts/${segment(accountId)}/clear-limit`, {}),
  /** 409 `ai_account_in_use` while agents use the account, unless `release` frees them (they then wait). */
  remove: (accountId: string, options: { release?: boolean } = {}) =>
    api.delete<void>(withRelease(`/me/ai-accounts/${segment(accountId)}`, options.release)),

  // --- Company accounts and agent bindings -------------------------------
  /** Accounts eligible in the company, with `canBind` per caller; with `agentId`, selectability for that agent. */
  listCompanyAccounts: (companyId: string, options: { agentId?: string | null } = {}) =>
    api.get<CompanyAiAccountsResponse>(
      options.agentId
        ? `/companies/${segment(companyId)}/ai-accounts?agentId=${segment(options.agentId)}`
        : `/companies/${segment(companyId)}/ai-accounts`,
    ),
  listBindings: (companyId: string) =>
    api.get<CompanyAiAccountBindingsResponse>(`/companies/${segment(companyId)}/ai-account-bindings`),
  /** Fork (2026-12-02): the company's automatic account order, first account first, and how many agents follow it. */
  getCompanyOrder: (companyId: string) =>
    api.get<CompanyAiAccountOrderResponse>(`/companies/${segment(companyId)}/ai-account-order`),
  /**
   * Company admins replace the whole order (at most `AI_ACCOUNT_AUTO_ORDER_MAX_ACCOUNTS`, each eligible here).
   * 409 `ai_account_auto_order_in_use` for an empty order while agents follow it.
   */
  setCompanyOrder: (companyId: string, input: SetCompanyAiAccountOrder) =>
    api.put<CompanyAiAccountOrderResponse>(`/companies/${segment(companyId)}/ai-account-order`, input),
  getAgentBinding: (agentId: string) =>
    api.get<AgentAiAccountBindingDetail>(`/agents/${segment(agentId)}/ai-account`),
  /**
   * Applies from the agent's next run; a running run keeps its account. `{ mode: "auto" }` (company admins) puts
   * the agent on the company's automatic account order; a fixed account or the device's own login takes it off.
   */
  setAgentBinding: (agentId: string, input: SetAgentAiAccount) =>
    api.put<SetAgentAiAccountResponse>(`/agents/${segment(agentId)}/ai-account`, input),
  /** Back to the agent's AI connection or the device's own login. */
  clearAgentBinding: (agentId: string) => api.delete<void>(`/agents/${segment(agentId)}/ai-account`),
  /** Fork: the agent's Codex fallback (its device's own Codex login while Claude is at its limit). */
  getCodexFallback: (agentId: string) =>
    api.get<AgentCodexFallbackView>(`/agents/${segment(agentId)}/codex-fallback`),
  /** Company admins; saves at once. */
  setCodexFallback: (agentId: string, input: SetAgentCodexFallback) =>
    api.put<AgentCodexFallbackView>(`/agents/${segment(agentId)}/codex-fallback`, input),
  /** Company admins confirm a migrated binding. */
  reviewAgentBinding: (agentId: string) =>
    api.post<AgentAiAccountBindingSummary>(`/agents/${segment(agentId)}/ai-account/review`, {}),

  // --- Instance admin ----------------------------------------------------
  listInstanceAccounts: () => api.get<InstanceAiAccountsResponse>("/instance/ai-accounts"),
  updateInstanceAccount,
  /** An admin disable is separate from the owner's own pause, so an admin never resumes what an owner withdrew. */
  setAdminDisabled: (accountId: string, adminDisabled: boolean, reason?: string | null) =>
    updateInstanceAccount(accountId, {
      adminDisabled,
      ...(reason !== undefined ? { reason } : {}),
    }),
  /** Owner transfer to an existing user: 422 for an unknown user, 409 when the new owner already has that e-mail hint. */
  transferOwner: (accountId: string, ownerUserId: string) => updateInstanceAccount(accountId, { ownerUserId }),
  clearInstanceLimit: (accountId: string) =>
    api.post<InstanceAiAccountSummary>(`/instance/ai-accounts/${segment(accountId)}/clear-limit`, {}),
  removeInstanceAccount: (accountId: string, options: { release?: boolean } = {}) =>
    api.delete<void>(withRelease(`/instance/ai-accounts/${segment(accountId)}`, options.release)),
  /** The binding backfill report: bound, unassigned and unbound agents, over-limit devices and the go/no-go preview. */
  getMigrationReport: () => api.get<AiAccountMigrationReport>("/instance/ai-accounts/migration"),
  /** Idempotent re-run of the backfill job. */
  runMigration: () => api.post<AiAccountMigrationReport>("/instance/ai-accounts/migration/run", {}),
};

/**
 * Refresh everything an account, binding or device change can touch: my
 * accounts, company accounts, bindings, agents' Claude account fields,
 * devices and the legacy host list.
 */
export function invalidateAiAccountPoolQueries(queryClient: QueryClient): Promise<unknown> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: aiAccountPoolKeys.all }),
    queryClient.invalidateQueries({ queryKey: executionDeviceKeys.all }),
    queryClient.invalidateQueries({ queryKey: queryKeys.instance.aiAccountHosts }),
  ]);
}
