import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import type { DepartmentSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { businessFinanceApi } from "../../../../api/business-finance";
import { departmentsApi } from "../../../../api/departments";
import type { BusinessFinanceAccessState } from "../../../../hooks/useBusinessFinanceAccess";
import { useForkTranslation } from "../../../../i18n";
import { queryKeys } from "../../../../lib/queryKeys";
import { roomCenterPath } from "../../decisions/links/decision-link-model";
import { FinanceOffNotice } from "../../finance/FinanceOffNotice";
import { OverviewTiles } from "../../finance/OverviewTiles";
import { financeErrorText } from "../../finance/finance-errors";
import { financeOffForOwner } from "../../finance/finance-model";
import { useOverviewFormat } from "../../finance/overview-format";
import { StatTile } from "../RoomVisuals";
import { SectionError } from "../SectionError";
import { InfoNote, InfoSection, type InfoLink } from "./RoomInfoBits";
import { ROOM_INFO_FINANCE_LINKS, roomDecisionCounts } from "./room-info-model";

/** The Decision Center's tab of every room (`?tab=all`); without a tab it opens the viewer's own ("Bana gelenler"). */
const ALL_DECISIONS_PATH = "/decision-center?tab=all";
const MY_DECISIONS_PATH = "/decision-center";

function TileLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="mt-1 self-start text-sm font-medium text-foreground underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}

/**
 * Fork (room info): "Kâr-zarar ve bekleyen kararlar" of the management room. This month's income, spend and profit come
 * from Finans `GET /summary` (owners only; Genel bakış's own tiles); everyone else gets one line saying who sees them.
 * The decisions waiting in this room, in the company and for the viewer come from the Decision Center's counts (the same
 * read and cache as the room page's decisions).
 */
export function RoomManagementBlock({
  companyId,
  room,
  finance,
}: {
  companyId: string;
  room: Pick<DepartmentSummary, "key">;
  finance: BusinessFinanceAccessState;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const access = finance.access;
  const owner = access?.role === "owner";
  const summaryQuery = useQuery({
    queryKey: queryKeys.businessFinance.summary(companyId, null),
    queryFn: () => businessFinanceApi.summary(companyId),
    enabled: owner,
    retry: false,
  });
  const decisionsQuery = useQuery({
    queryKey: queryKeys.departments.decisionCenter(companyId, "all"),
    queryFn: () => departmentsApi.decisionCenter(companyId, "all"),
  });
  const counts = decisionsQuery.data ? roomDecisionCounts(decisionsQuery.data.counts, room.key) : null;

  let pnl: ReactNode;
  if (!access) {
    pnl = finance.loading ? (
      <InfoNote note="loading">{t("roomInfo.loading")}</InfoNote>
    ) : (
      <SectionError title={t("roomInfo.accessError")} error={financeErrorText(finance.error, t)} onRetry={finance.refetch} />
    );
  } else if (!owner) {
    pnl = <InfoNote note="ownerOnly">{t("roomInfo.management.pnlOwnerOnly")}</InfoNote>;
  } else {
    pnl = (
      <>
        {financeOffForOwner(access) ? <FinanceOffNotice text={t("roomInfo.management.offOwner")} /> : null}
        {summaryQuery.isError ? (
          <SectionError title={t("roomInfo.management.pnlError")} error={financeErrorText(summaryQuery.error, t)} onRetry={() => void summaryQuery.refetch()} />
        ) : !summaryQuery.data ? (
          <InfoNote note="loading">{t("roomInfo.loading")}</InfoNote>
        ) : (
          <div data-room-info-pnl="" className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-foreground">{t("roomInfo.management.pnlTitle", { month: fmt.month(summaryQuery.data.month) })}</h3>
            <OverviewTiles summary={summaryQuery.data} />
          </div>
        )}
      </>
    );
  }

  const links: InfoLink[] = owner ? [{ key: "overview", to: ROOM_INFO_FINANCE_LINKS.overview, text: t("roomInfo.management.overviewLink") }] : [];

  return (
    <InfoSection block="management" title={t("roomInfo.management.title")} subtitle={t("roomInfo.management.subtitle")} links={links}>
      {pnl}
      <div className="flex flex-col gap-2" data-room-info-decisions-waiting="">
        <h3 className="text-sm font-semibold text-foreground">{t("roomInfo.management.decisionsTitle")}</h3>
        {decisionsQuery.isError ? (
          <SectionError title={t("roomInfo.management.decisionsError")} error={decisionsQuery.error} onRetry={() => void decisionsQuery.refetch()} />
        ) : !counts ? (
          <InfoNote note="loading">{t("roomInfo.loading")}</InfoNote>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <StatTile label={t("roomInfo.management.room")} value={counts.room} tone={counts.room > 0 ? "attention" : "default"}>
              <TileLink to={roomCenterPath(room.key)}>{t("roomInfo.management.roomLink")}</TileLink>
            </StatTile>
            <StatTile label={t("roomInfo.management.company")} value={counts.company}>
              <TileLink to={ALL_DECISIONS_PATH}>{t("roomInfo.management.companyLink")}</TileLink>
            </StatTile>
            <StatTile label={t("roomInfo.management.mine")} value={counts.mine} tone={counts.mine > 0 ? "attention" : "default"}>
              <TileLink to={MY_DECISIONS_PATH}>{t("roomInfo.management.mineLink")}</TileLink>
            </StatTile>
          </div>
        )}
      </div>
    </InfoSection>
  );
}
