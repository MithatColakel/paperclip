import type { ReactNode } from "react";
import { ChartLine, Clock, Lock } from "lucide-react";
import type { BusinessFinanceAccess, BusinessFinanceTab } from "@paperclipai/shared";
import { Navigate } from "@/lib/router";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import { financeGate, type FinanceGate } from "../../../components/departments/finance/finance-model";
import { useCompany } from "../../../context/CompanyContext";
import { useBusinessFinanceAccess } from "../../../hooks/useBusinessFinanceAccess";
import { useForkTranslation } from "../../../i18n";

export interface FinancePageContext {
  access: BusinessFinanceAccess;
  companyId: string;
}

function FinanceBlocked({ gate }: { gate: Exclude<FinanceGate, { kind: "open" } | { kind: "redirect" }> }) {
  const { t } = useForkTranslation();
  const copy =
    gate.kind === "noAccess"
      ? { icon: Lock, title: t("finance.route.noAccessTitle"), message: t("finance.route.noAccessText") }
      : gate.kind === "off"
        ? { icon: ChartLine, title: t("finance.route.offTitle"), message: t("finance.route.offText") }
        : { icon: Clock, title: t("finance.route.noPageTitle"), message: t("finance.route.noPageText") };
  return (
    <div role="status" className="p-6 md:p-8" data-finance-blocked={gate.kind}>
      <EmptyState icon={copy.icon} title={copy.title} message={copy.message} />
    </div>
  );
}

function useFinanceAccessGate(tab: BusinessFinanceTab | null) {
  const { selectedCompanyId } = useCompany();
  const finance = useBusinessFinanceAccess(selectedCompanyId);
  const gate = finance.access ? financeGate(finance.access, tab) : null;
  return { companyId: selectedCompanyId ?? null, finance, gate };
}

function AccessError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useForkTranslation();
  return (
    <div className="p-6 md:p-8">
      <EmptyState
        icon={ChartLine}
        title={t("finance.route.loadError")}
        message={financeErrorText(error, t)}
        action={t("finance.common.retry")}
        hideActionIcon
        onAction={onRetry}
      />
    </div>
  );
}

/**
 * Fork (finance): every Finans page renders inside this wrapper (doc §11.1). It reads `GET /access` and sends a
 * person without the tab to their first allowed tab, or explains why there is nothing to see (role `none`, the module
 * off for a non-owner, or no page of theirs in this build). The server still enforces every rule.
 */
export function FinanceRoute({
  tab,
  children,
}: {
  tab: BusinessFinanceTab;
  children: (context: FinancePageContext) => ReactNode;
}) {
  const { companyId, finance, gate } = useFinanceAccessGate(tab);
  if (!companyId || (finance.loading && !finance.access)) return <PageSkeleton />;
  if (!finance.access || !gate) return <AccessError error={finance.error} onRetry={finance.refetch} />;
  if (gate.kind === "redirect") return <Navigate to={gate.to} replace />;
  if (gate.kind !== "open") return <FinanceBlocked gate={gate} />;
  return <>{children({ access: finance.access, companyId })}</>;
}

/**
 * Fork (finance): `/:prefix/finance` and tabs of later phases (`finance/overview`, `finance/budget`, …): the first
 * page the person may open (Kaynaklar in phase 1a).
 */
export function FinanceIndex() {
  const { companyId, finance, gate } = useFinanceAccessGate(null);
  if (!companyId || (finance.loading && !finance.access)) return <PageSkeleton />;
  if (!finance.access || !gate) return <AccessError error={finance.error} onRetry={finance.refetch} />;
  if (gate.kind === "redirect") return <Navigate to={gate.to} replace />;
  if (gate.kind === "open") return null;
  return <FinanceBlocked gate={gate} />;
}
