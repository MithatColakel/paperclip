import { useQuery } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import type { BusinessFinanceAccess } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { accessApi } from "../../../api/access";
import { useCompany } from "../../../context/CompanyContext";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { FINANCE_COMPANIES_PATH } from "./finance-model";
import { ownedLiveCompanyIds, showsAllCompaniesLink } from "./overview-model";

/**
 * Fork (finance): the header's "Tüm şirketler" link (doc §11.1, FinansBaslik): shown to an owner of this company who
 * owns at least one more live company, by the rule of `GET /api/me/business-finance/summary`. The board access
 * snapshot (shared with the menu) is read only when the person sees more than one live company; the summary page
 * itself reads the figures.
 */
export function AllCompaniesLink({ access }: { access: BusinessFinanceAccess }) {
  const { t } = useForkTranslation();
  const { companies } = useCompany();
  const liveCount = (companies ?? []).filter((company) => company.status !== "archived").length;
  const enabled = access.role === "owner" && liveCount > 1;
  const board = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    enabled,
    retry: false,
    staleTime: 30_000,
  });
  const owned = enabled ? ownedLiveCompanyIds(board.data, companies) : [];
  if (!showsAllCompaniesLink(access.role, owned)) return null;
  return (
    <Button asChild variant="outline" size="sm">
      <Link to={FINANCE_COMPANIES_PATH} aria-label={t("financeOverview.header.allCompaniesLabel")} data-finance-all-companies="">
        <Building2 aria-hidden="true" />
        {t("financeOverview.header.allCompanies")}
      </Link>
    </Button>
  );
}
