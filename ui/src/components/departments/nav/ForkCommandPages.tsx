import { useQuery } from "@tanstack/react-query";
import { Activity, BadgeCheck, Building2, ChartLine, CheckCheck, DoorOpen, Map as MapIcon } from "lucide-react";
import { CommandGroup, CommandItem, CommandSeparator } from "@/components/ui/command";
import { departmentsApi } from "../../../api/departments";
import { useCompany } from "../../../context/CompanyContext";
import { useForkTranslation } from "../../../i18n";
import { FORK_HOME_PATH, useForkShellActive } from "../../../lib/fork-home";
import { queryKeys } from "../../../lib/queryKeys";
// Fork (Kararlarım): every company's decisions, for people in more than one company.
import { useMyDecisionCounts } from "../../../hooks/useMyDecisionCounts";
import { MY_DECISIONS_PATH } from "../decisions/my-decisions-model";
// Fork (finance): Finans, shown with the menu row's rule (doc/business-finance.md §11.2).
import { useBusinessFinanceAccess } from "../../../hooks/useBusinessFinanceAccess";
import { financeMenuTarget } from "../finance/finance-model";

/**
 * Fork (UI tour A6): the command palette's fork pages — Bina, Karar merkezi,
 * Kararlarım (people in more than one company), Yol haritası, Finans (when the
 * menu shows its row), each room and Ajanların işleri — above Paperclip's own pages.
 * Renders nothing outside the fork shell. The rooms and the Finans access come
 * from their cached reads, read only while the palette is open.
 */
export function ForkCommandPages({ open, onGo }: { open: boolean; onGo: (path: string) => void }) {
  return useForkShellActive() ? <CommandPages open={open} onGo={onGo} /> : null;
}

function CommandPages({ open, onGo }: { open: boolean; onGo: (path: string) => void }) {
  const { t } = useForkTranslation();
  const { selectedCompanyId } = useCompany();
  const companyId = selectedCompanyId ?? "";
  const rooms = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: open && Boolean(selectedCompanyId),
    staleTime: 60_000,
  });
  const roomList = (rooms.data?.departments ?? []).filter((room) => !room.archivedAt);
  const myDecisions = useMyDecisionCounts();
  // Fork (finance): the same target as the menu row; null (no entry) while the access is unknown or the row is hidden.
  const { access: financeAccess } = useBusinessFinanceAccess(selectedCompanyId, { enabled: open });
  const financeTarget = financeMenuTarget(financeAccess);

  return (
    <>
      <CommandGroup heading={t("nav2.palette.heading")}>
        <CommandItem onSelect={() => onGo(FORK_HOME_PATH)} data-testid="command-fork-building">
          <Building2 className="mr-2 h-4 w-4" />
          {t("nav2.palette.building")}
        </CommandItem>
        <CommandItem onSelect={() => onGo("/decision-center")}>
          <BadgeCheck className="mr-2 h-4 w-4" />
          {t("nav2.palette.decisionCenter")}
        </CommandItem>
        {myDecisions.active ? (
          <CommandItem onSelect={() => onGo(MY_DECISIONS_PATH)}>
            <CheckCheck className="mr-2 h-4 w-4" />
            {t("myDecisions.navLabel")}
          </CommandItem>
        ) : null}
        <CommandItem onSelect={() => onGo("/roadmap")}>
          <MapIcon className="mr-2 h-4 w-4" />
          {t("nav2.palette.roadmap")}
        </CommandItem>
        {financeTarget ? (
          <CommandItem onSelect={() => onGo(financeTarget)}>
            <ChartLine className="mr-2 h-4 w-4" />
            {t("finance.nav.menuRow")}
          </CommandItem>
        ) : null}
        {roomList.map((room) => (
          <CommandItem key={room.id} onSelect={() => onGo(`/rooms/${room.key}`)}>
            <DoorOpen className="mr-2 h-4 w-4" />
            {t("nav2.palette.room", { name: room.name })}
          </CommandItem>
        ))}
        <CommandItem onSelect={() => onGo("/agent-work")}>
          <Activity className="mr-2 h-4 w-4" />
          {t("nav2.palette.agentWork")}
        </CommandItem>
      </CommandGroup>
      <CommandSeparator />
    </>
  );
}

/** The old dashboard's name in the palette inside the fork shell ("Eski pano"); null outside it. */
export function useForkDashboardLabel(): string | null {
  const active = useForkShellActive();
  const { t } = useForkTranslation();
  return active ? t("nav2.oldDashboard") : null;
}
