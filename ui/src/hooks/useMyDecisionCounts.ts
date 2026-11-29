import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { MyDecisionCompanyCount } from "@paperclipai/shared";
import { departmentsApi } from "../api/departments";
import { useCompany } from "../context/CompanyContext";
import { countsByCompany } from "../components/departments/decisions/my-decisions-model";
import { useForkShellActive } from "../lib/fork-home";
import { queryKeys } from "../lib/queryKeys";

export interface MyDecisionCounts {
  /**
   * The cross-company entries show: the fork shell is on and the person is an
   * active member of more than one live company. With one company the
   * company's own "Karar merkezi" count already says it all.
   */
  active: boolean;
  /** Decisions waiting for the person, every company together. */
  total: number;
  /** Companies with at least one decision waiting. */
  companiesWithWork: number;
  /** Companies counted (the person's live memberships). */
  companyCount: number;
  byCompany: Record<string, MyDecisionCompanyCount>;
}

/**
 * Fork (Kararlarım): the person's waiting decisions in every company they
 * belong to, for the menus (the sidebar's "Kararlarım: tüm şirketler" row, the
 * company menu and the phone's "Kararlar" tab). One light request for every
 * company, refreshed once a minute and shared by every menu (one query key);
 * nothing is read outside the fork shell or for a person with one company.
 */
export function useMyDecisionCounts(): MyDecisionCounts {
  const shellActive = useForkShellActive();
  const { companies } = useCompany();
  const liveCompanyCount = useMemo(
    () => (companies ?? []).filter((company) => company.status !== "archived").length,
    [companies],
  );
  const query = useQuery({
    queryKey: queryKeys.departments.myDecisionCounts,
    queryFn: () => departmentsApi.myDecisionCounts(),
    enabled: shellActive && liveCompanyCount > 1,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  return useMemo(() => {
    const entries = query.data?.companies ?? [];
    return {
      active: shellActive && liveCompanyCount > 1 && entries.length > 1,
      total: query.data?.total ?? 0,
      companiesWithWork: entries.filter((entry) => entry.mine > 0).length,
      companyCount: entries.length,
      byCompany: countsByCompany(entries),
    };
  }, [liveCompanyCount, query.data, shellActive]);
}
