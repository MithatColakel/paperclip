import { useQuery } from "@tanstack/react-query";
import type { BusinessFinanceAccess } from "@paperclipai/shared";
import { businessFinanceApi } from "../api/business-finance";
import { agentCostsLabelOn } from "../components/departments/finance/finance-model";
import { useForkTranslation } from "../i18n";
import { queryKeys } from "../lib/queryKeys";

export interface BusinessFinanceAccessState {
  /** Null while unknown (loading, failed, or no company). */
  access: BusinessFinanceAccess | null;
  loading: boolean;
  error: unknown;
  refetch: () => void;
}

/**
 * Fork (finance): the viewer's Finans access in a company (`GET /business-finance/access`, doc §6.2.1): whether the
 * module is on, the role, the tabs and the tab counts. One query key per company, shared by the menu row, the costs
 * label, the header and `FinanceRoute`, so it is read once. Never 403 for a member (role `none`).
 */
export function useBusinessFinanceAccess(
  companyId: string | null | undefined,
  options: { enabled?: boolean } = {},
): BusinessFinanceAccessState {
  const id = companyId ?? "";
  const query = useQuery({
    queryKey: queryKeys.businessFinance.access(id),
    queryFn: () => businessFinanceApi.access(id),
    enabled: Boolean(companyId) && (options.enabled ?? true),
    staleTime: 60_000,
    retry: false,
  });
  return {
    access: query.data ?? null,
    loading: query.isLoading,
    error: query.error,
    refetch: () => void query.refetch(),
  };
}

/**
 * Fork (finance): "Ajan maliyeti" / "Agent costs" while Finans is on in the company (doc §11.2); null otherwise, and
 * the caller keeps its own costs label.
 */
export function useAgentCostsLabel(companyId: string | null | undefined, options: { enabled?: boolean } = {}): string | null {
  const { t } = useForkTranslation();
  const { access } = useBusinessFinanceAccess(companyId, options);
  return agentCostsLabelOn(access) ? t("nav.agentCosts") : null;
}
