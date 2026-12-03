import { useCallback, useEffect, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, DoorClosed } from "lucide-react";
import type { DepartmentSummary } from "@paperclipai/shared";
import { Link, useNavigate, useParams, useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { accessApi } from "../../api/access";
import { agentsApi } from "../../api/agents";
import { departmentsApi } from "../../api/departments";
// Fork (owner decision 2026-12-03): who may change this room (owners and admins, or its Responsible person).
import { roomSettingsApi, roomSettingsKeys } from "../../api/roomSettings";
import { heartbeatsApi } from "../../api/heartbeats";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { cn } from "../../lib/utils";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { DecisionCenterCard } from "../../components/departments/DecisionCenterCard";
import { RoomAgentsTable } from "../../components/departments/rooms/RoomAgentsTable";
import { RoomAssignedItems, RoomCampaigns, RoomProjects } from "../../components/departments/rooms/RoomRoadmap";
import { RoomShortcuts } from "../../components/departments/rooms/RoomShortcuts";
import { AgentBadge, PeopleGroup, RoomDot, StatTile } from "../../components/departments/rooms/RoomVisuals";
import { SectionError } from "../../components/departments/rooms/SectionError";
import { RoomOpenWork } from "../../components/departments/rooms/RoomOpenWork";
import { RoomFlowWaits } from "../../components/departments/rooms/RoomFlowWaits";
import { StandingRules } from "../../components/departments/rooms/StandingRules";
// Fork (chat lane, plan §7.13): talk to the room's lead straight from its page.
import { ChatWithAgentButton } from "../../components/departments/chat/ChatWithAgentButton";
// Fork (UI tour B6): the room's decisions are short rows that open the Karar merkezi.
import { useDecisionsOnlyInCenter } from "../../lib/fork-decisions";
import { DecisionLinkList } from "../../components/departments/decisions/links/DecisionLinkRow";
import { CenterDecisionLink } from "../../components/departments/decisions/links/CenterDecisionLink";
import { roomCenterPath } from "../../components/departments/decisions/links/decision-link-model";
// Fork (UI tour A3): a room's address in a company without rooms shows the setup guide.
import { RoomsSetupGuide } from "../../components/departments/setup/RoomsSetupGuide";
// Fork (UX list A5): the Kreatif room carries the creative pipeline as a tab.
import { CreativePipeline } from "./CreativePipeline";
// Fork (finance): the room that decides marketing carries its money tab (doc/business-finance.md §11.1 FinansPazarlama).
import { RoomMoneyTab } from "../../components/departments/finance/RoomMoneyTab";
import { roomMoneyTabVisible } from "../../components/departments/finance/money-tabs-model";
import { useBusinessFinanceAccess } from "../../hooks/useBusinessFinanceAccess";
// Fork (room info, owner 2026-11-30): every room's "Bilgiler" tab, its blocks chosen from the room's own data.
import { RoomInfoTab } from "../../components/departments/rooms/info/RoomInfoTab";
import {
  agentDisplayStatus,
  agentHref,
  canManageRoomRules,
  decisionsForRoom,
  handlesMarketing,
  membersByRole,
  parseRoomTab,
  roomAgentsWithLead,
  roomPageTabs,
  roomRunningCount,
  runningAgentIds,
  sortDecisionsByUrgency,
  type RoomTab,
} from "../../components/departments/rooms/room-helpers";

const OVERVIEW_DECISIONS = 3;

/** UX list A5: the room that decides creative work also shows the pipeline (`?tab=creative`). */
// Fork (finance): the room that decides marketing also shows its money (`?tab=money`).
type RoomPageTab = RoomTab | "creative" | "money";
const CREATIVE_TAB = "creative";
const MONEY_TAB = "money";

function RoomHeader({
  room,
  urlKeyOf,
  canEdit,
}: {
  room: DepartmentSummary;
  urlKeyOf: (agentId: string) => string | null;
  /** Fork (2026-12-03): the viewer may change this room; shows "Odayı düzenle". */
  canEdit: boolean;
}) {
  const { t } = useForkTranslation();
  const { deciders, members } = membersByRole(room);
  return (
    <header className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <RoomDot color={room.color} className="size-3" />
          <h1 className="text-2xl font-semibold text-foreground">{room.name}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit ? (
            <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
              <Link to={`/company/settings/rooms?room=${encodeURIComponent(room.id)}`}>{t("rooms.editRoom")}</Link>
            </Button>
          ) : null}
          {room.leadAgent ? (
            <ChatWithAgentButton
              agent={room.leadAgent}
              size="default"
              label={t("chat.button.label", { name: room.leadAgent.name })}
            />
          ) : null}
        </div>
      </div>
      {room.description ? (
        <p className="max-w-3xl text-sm text-muted-foreground wrap-anywhere">{room.description}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <PeopleGroup label={t("rooms.people.deciders")} people={deciders} emptyText={t("rooms.people.ownerDecides")} />
        <PeopleGroup label={t("rooms.people.members")} people={members} />
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("rooms.people.lead")}</span>
          {room.leadAgent ? (
            <Link
              to={agentHref(room.leadAgent, urlKeyOf(room.leadAgent.id))}
              className="inline-flex min-w-0 items-center gap-2 text-foreground hover:underline"
            >
              <AgentBadge name={room.leadAgent.name} />
              <span className="truncate">{room.leadAgent.name}</span>
            </Link>
          ) : (
            <span className="text-foreground">{t("rooms.people.noLead")}</span>
          )}
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("rooms.people.agents")}</span>
          <span className="font-medium text-foreground">{roomAgentsWithLead(room).length}</span>
        </div>
      </div>
    </header>
  );
}

/** Oda sayfası: one room's people, decisions, products, agents and standing rules. */
export function RoomPage() {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  const { roomKey = "" } = useParams<{ roomKey: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = parseRoomTab(searchParams.get("tab"));
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const queryClient = useQueryClient();

  const companyId = selectedCompanyId ?? "";
  const hasCompany = Boolean(selectedCompanyId);
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: hasCompany,
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  // Fork (UI tour B6): decisions are answered in the Karar merkezi; this page lists them as rows.
  const onlyInCenter = useDecisionsOnlyInCenter(selectedCompanyId);
  // An answer changes the "decisions waiting" count on the room's releases and campaigns.
  const refreshRoadmap = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["roadmap", companyId] });
  }, [queryClient, companyId]);
  const room = useMemo(
    () => departmentsQuery.data?.departments.find((department) => department.key === roomKey) ?? null,
    [departmentsQuery.data, roomKey],
  );
  const ready = hasCompany && enabled && Boolean(room);

  const decisionsQuery = useQuery({
    queryKey: queryKeys.departments.decisionCenter(companyId, "all"),
    queryFn: () => departmentsApi.decisionCenter(companyId, "all"),
    enabled: ready,
  });
  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    enabled: ready,
  });
  const liveRunsQuery = useQuery({
    queryKey: queryKeys.liveRuns(companyId),
    queryFn: () => heartbeatsApi.liveRunsForCompany(companyId),
    enabled: ready,
  });
  const accessQuery = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    enabled: ready,
    retry: false,
    staleTime: 30_000,
  });
  // Fork (2026-12-03): which rooms the viewer may change (the server's `manageableRoomIds`).
  const roomSettingsQuery = useQuery({
    queryKey: roomSettingsKeys.settings(companyId),
    queryFn: () => roomSettingsApi.settings(companyId),
    enabled: ready,
  });
  // Fork (finance): Finans access decides the money tab; read only for the room that decides marketing.
  const financeAccess = useBusinessFinanceAccess(selectedCompanyId, { enabled: ready && Boolean(room && handlesMarketing(room)) });

  useEffect(() => {
    setBreadcrumbs([{ label: t("building.title"), href: "/building" }, { label: room?.name ?? roomKey }]);
  }, [setBreadcrumbs, t, room?.name, roomKey]);

  const setTab = useCallback(
    (next: RoomPageTab) => {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          if (next === "overview") params.delete("tab");
          else params.set("tab", next);
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const running = useMemo(
    () => (liveRunsQuery.data ? runningAgentIds(liveRunsQuery.data) : null),
    [liveRunsQuery.data],
  );
  const agentsById = useMemo(
    () => new Map((agentsQuery.data ?? []).map((agent) => [agent.id, agent])),
    [agentsQuery.data],
  );
  const statusOf = useCallback(
    (agent: { id: string; status: string }) =>
      agentDisplayStatus(agentsById.get(agent.id)?.status ?? agent.status, running?.has(agent.id) ?? false),
    [agentsById, running],
  );
  const urlKeyOf = useCallback((agentId: string) => agentsById.get(agentId)?.urlKey ?? null, [agentsById]);
  const roomDecisions = useMemo(
    () => (decisionsQuery.data ? sortDecisionsByUrgency(decisionsForRoom(decisionsQuery.data.items, roomKey)) : []),
    [decisionsQuery.data, roomKey],
  );

  if (!selectedCompanyId || departmentsQuery.isLoading) {
    return <PageSkeleton variant="detail" />;
  }

  if (departmentsQuery.isError) {
    return (
      <EmptyState
        icon={DoorClosed}
        title={t("rooms.loadError")}
        message={departmentsQuery.error instanceof Error ? departmentsQuery.error.message : ""}
        action={t("common.retry")}
        hideActionIcon
        onAction={() => void departmentsQuery.refetch()}
      />
    );
  }

  if (!enabled) {
    return (
      <div className="flex flex-col gap-6 p-6 md:p-8">
        <RoomsSetupGuide companyId={companyId} headingLevel="h1" className="max-w-3xl" />
      </div>
    );
  }

  if (!room) {
    return (
      <EmptyState
        icon={DoorClosed}
        title={t("rooms.notFoundTitle")}
        message={t("rooms.notFoundText", { key: roomKey })}
        action={t("rooms.backToBuilding")}
        hideActionIcon
        onAction={() => navigate("/building")}
      />
    );
  }

  const canManage = canManageRoomRules(accessQuery.data, companyId, room);
  const canEditRoom = Boolean(
    roomSettingsQuery.data
      && (roomSettingsQuery.data.canManage || (roomSettingsQuery.data.manageableRoomIds ?? []).includes(room.id)),
  );
  const creativeRoom = room.categories.includes("creative");
  // Fork (finance): owners and marketing deciders get the money tab while Finans is on and returns have shipped.
  const moneyTab = roomMoneyTabVisible(financeAccess.access, room);
  const requestedTab = searchParams.get("tab");
  const pageTab: RoomPageTab =
    creativeRoom && requestedTab === CREATIVE_TAB ? CREATIVE_TAB : moneyTab && requestedTab === MONEY_TAB ? MONEY_TAB : tab;
  const roomOwnTabs: RoomPageTab[] = [];
  if (creativeRoom) roomOwnTabs.push(CREATIVE_TAB);
  if (moneyTab) roomOwnTabs.push(MONEY_TAB);
  // Fork (room info): the overview and "Bilgiler" first in every room, then the room's own tabs, then the rest.
  const pageTabs: RoomPageTab[] = roomPageTabs(roomOwnTabs);
  const decisionCount = decisionsQuery.data ? roomDecisions.length : room.stats.pendingDecisions;
  const tabCounts: Record<RoomPageTab, number | null> = {
    overview: null,
    info: null,
    creative: null,
    money: null,
    decisions: decisionCount,
    agents: roomAgentsWithLead(room).length,
    rules: room.standingRules.length,
  };

  const decisionsError = decisionsQuery.isError ? (
    <SectionError
      title={t("decisionCenter.loadError")}
      error={decisionsQuery.error}
      onRetry={() => void decisionsQuery.refetch()}
    />
  ) : null;

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      <RoomHeader room={room} urlKeyOf={urlKeyOf} canEdit={canEditRoom} />

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("rooms.tabsLabel")}>
        {pageTabs.map((key) => {
          const active = key === pageTab;
          const count = tabCounts[key];
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => setTab(key)}
              className={cn(
                "inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium transition-colors",
                active
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-background text-foreground hover:bg-accent",
              )}
            >
              {key === CREATIVE_TAB
                ? t("nav2.creative.tab")
                : key === MONEY_TAB
                  ? t("financeTabs.room.tab")
                  : key === "info"
                    ? t("roomInfo.tab")
                    : t(`rooms.tabs.${key}`)}
              {count !== null ? <span className="font-semibold">{count}</span> : null}
            </button>
          );
        })}
      </div>

      {/* Fork (room info): what this room needs to know, from its own data (connections, versions, queue, money). */}
      {pageTab === "info" ? (
        <RoomInfoTab companyId={companyId} room={room} rooms={departmentsQuery.data?.departments ?? [room]} />
      ) : null}

      {pageTab === CREATIVE_TAB ? <CreativePipeline embedded /> : null}

      {/* Fork (finance): the marketing room's money (budget, returns and its open money cards). */}
      {pageTab === MONEY_TAB && financeAccess.access ? (
        <RoomMoneyTab companyId={companyId} room={room} access={financeAccess.access} />
      ) : null}

      {pageTab === "overview" ? (
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          <div className="flex min-w-0 flex-1 flex-col gap-8">
            <section aria-label={t("rooms.overview.statsLabel")} className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <StatTile label={t("rooms.overview.tiles.running")} value={roomRunningCount(room, running)} />
              <StatTile
                label={t("rooms.overview.tiles.pending")}
                value={decisionCount}
                tone={decisionCount > 0 ? "attention" : "default"}
              />
              <StatTile label={t("rooms.overview.tiles.done")} value={room.stats.doneToday} />
              <StatTile label={t("rooms.overview.tiles.open")} value={room.stats.openTasks} />
            </section>

            {/* Fork (flow-waits): unassigned and coordinator-held work, only when there is some (plan §7.12). */}
            <RoomFlowWaits departmentId={room.id} />

            <section aria-labelledby="room-decisions-title" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="room-decisions-title" className="text-base font-semibold text-foreground">
                  {t("rooms.overview.decisionsTitle")}
                </h2>
                {roomDecisions.length > OVERVIEW_DECISIONS ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => setTab("decisions")}>
                    {t("rooms.overview.seeAll", { count: roomDecisions.length })}
                  </Button>
                ) : null}
              </div>
              {decisionsError}
              {decisionsQuery.isLoading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
              {decisionsQuery.data && roomDecisions.length === 0 ? (
                <p className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-5 text-sm text-muted-foreground">
                  <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
                  {t("rooms.overview.decisionsEmpty")}
                </p>
              ) : null}
              {onlyInCenter ? (
                roomDecisions.length > 0 ? (
                  <>
                    <DecisionLinkList items={roomDecisions.slice(0, OVERVIEW_DECISIONS)} />
                    <CenterDecisionLink
                      to={roomCenterPath(room.key)}
                      label={t("decisionLinks.openRoomInCenter")}
                      variant="outline"
                      className="self-start"
                    />
                  </>
                ) : null
              ) : (
                roomDecisions.slice(0, OVERVIEW_DECISIONS).map((item) => (
                  <DecisionCenterCard
                    key={`${item.subjectKind}:${item.subjectId}`}
                    item={item}
                    onAnswered={refreshRoadmap}
                  />
                ))
              )}
            </section>

            <RoomProjects companyId={companyId} projects={room.projects} />
            <RoomAssignedItems companyId={companyId} room={room} />
            {handlesMarketing(room) ? <RoomCampaigns companyId={companyId} /> : null}
          </div>

          <aside className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
            <RoomOpenWork departmentId={room.id} />
            <RoomShortcuts room={room} />
            <section
              aria-labelledby="room-rules-summary-title"
              className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
            >
              <h2 id="room-rules-summary-title" className="text-sm font-semibold text-foreground">
                {t("rooms.overview.rulesTitle")}
              </h2>
              {room.standingRules.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t("rooms.rules.empty")}</p>
              ) : (
                <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed text-foreground">
                  {room.standingRules.map((rule) => (
                    <li key={rule.id} className="wrap-anywhere">
                      {rule.body}
                    </li>
                  ))}
                </ul>
              )}
              {/* Fork (2026-12-03): only people who may write the room's rules see the edit button. */}
              {canManage === true ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-1 self-start"
                  onClick={() => setTab("rules")}
                >
                  {t("rooms.overview.editRules")}
                </Button>
              ) : null}
            </section>
          </aside>
        </div>
      ) : null}

      {pageTab === "decisions" ? (
        <section aria-labelledby="room-all-decisions-title" className="flex max-w-4xl flex-col gap-4">
          <h2 id="room-all-decisions-title" className="sr-only">
            {t("rooms.tabs.decisions")}
          </h2>
          {decisionsError}
          {decisionsQuery.isLoading ? <PageSkeleton /> : null}
          {decisionsQuery.data && roomDecisions.length === 0 ? (
            <EmptyState
              icon={CheckCircle2}
              title={t("rooms.overview.decisionsEmpty")}
              message={t("building.summary.noneText")}
            />
          ) : null}
          {onlyInCenter ? (
            roomDecisions.length > 0 ? (
              <>
                <DecisionLinkList items={roomDecisions} />
                <CenterDecisionLink
                  to={roomCenterPath(room.key)}
                  label={t("decisionLinks.openRoomInCenter")}
                  className="self-start"
                />
              </>
            ) : null
          ) : (
            roomDecisions.map((item) => (
              <DecisionCenterCard key={`${item.subjectKind}:${item.subjectId}`} item={item} onAnswered={refreshRoadmap} />
            ))
          )}
        </section>
      ) : null}

      {pageTab === "agents" ? (
        <section aria-labelledby="room-agents-title" className="flex flex-col gap-3">
          <h2 id="room-agents-title" className="text-base font-semibold text-foreground">
            {t("rooms.agents.title")}
          </h2>
          {agentsQuery.isError ? (
            <SectionError
              title={t("building.sectionError")}
              error={agentsQuery.error}
              onRetry={() => void agentsQuery.refetch()}
            />
          ) : null}
          <RoomAgentsTable
            room={room}
            agentsById={agentsById}
            statusOf={statusOf}
            rooms={departmentsQuery.data?.departments ?? [room]}
            canEdit={canEditRoom}
          />
        </section>
      ) : null}

      {pageTab === "rules" ? (
        <div className="max-w-3xl">
          <StandingRules key={room.id} room={room} canManage={canManage} />
        </div>
      ) : null}
    </div>
  );
}
