import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Bot, Inbox, Users } from "lucide-react";
import { compareAgentWorkRooms } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/select";
import { agentWorkApi, agentWorkKeys } from "../../api/agentWork";
import { departmentsApi } from "../../api/departments";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { queryKeys } from "../../lib/queryKeys";
import { cn } from "../../lib/utils";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { AgentsView } from "../../components/departments/agent-work/AgentsView";
import { FlowRail } from "../../components/departments/agent-work/FlowRail";
import { FlowView } from "../../components/departments/agent-work/FlowView";
import { TimelineView } from "../../components/departments/agent-work/TimelineView";
import { useAgentWorkText } from "../../components/departments/agent-work/useAgentWorkText";
// Fork (UI tour A3): the page works without rooms (no room filter), with a one-line band.
import { RoomlessBand } from "../../components/departments/setup/RoomlessBand";
// Fork (UX list A4): the old Decisions page's stuck-work alerts, for owners and admins.
import { SystemAlertsSection } from "../../components/departments/nav/SystemAlertsSection";
import { useViewerIsOwnerOrAdmin } from "../../components/departments/setup/useCanSetUpRooms";
import {
  AGENT_WORK_VIEWS,
  ALL_ROOMS,
  filterByRoom,
  headerCounts,
  NO_ROOM,
  summaryLine,
  type AgentWorkView,
} from "./agent-work/model";
import { formatClock, localDayKey, localDayStart } from "./agent-work/time";
import { useNow } from "./agent-work/useNow";

/** The page polls the server this often (and moves elapsed times on the same beat). */
const REFRESH_MS = 30_000;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Ajanların işleri: what each agent is doing now, and where work waits in the flow. */
export function AgentWork() {
  const { t, language } = useAgentWorkText();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const [view, setView] = useState<AgentWorkView>("agents");
  const [roomKey, setRoomKey] = useState<string>(ALL_ROOMS);
  const now = useNow(REFRESH_MS);

  useEffect(() => {
    setBreadcrumbs([{ label: t("agentWork.title") }]);
  }, [setBreadcrumbs, t]);

  const companyId = selectedCompanyId ?? "";
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  const workQuery = useQuery({
    queryKey: agentWorkKeys.overview(companyId, localDayKey(now)),
    queryFn: () => agentWorkApi.overview(companyId, { dayStart: localDayStart(now) }),
    enabled: Boolean(selectedCompanyId),
    refetchInterval: REFRESH_MS,
  });

  const data = workQuery.data;
  // The filter lists the rooms in the owner's order, like the groups and the timeline below it.
  const rooms = useMemo(
    () => [...(departmentsQuery.data?.departments ?? [])].sort(compareAgentWorkRooms),
    [departmentsQuery.data],
  );
  // A room picked in another company, or archived since, falls back to all rooms.
  const roomFilter =
    roomKey === ALL_ROOMS || roomKey === NO_ROOM || rooms.some((room) => room.key === roomKey) ? roomKey : ALL_ROOMS;
  const agents = useMemo(() => (data ? filterByRoom(data.agents, roomFilter) : []), [data, roomFilter]);
  const summary = useMemo(() => (data ? summaryLine(headerCounts(data), t) : null), [data, t]);
  const hasRoomlessAgents = data?.agents.some((agent) => !agent.room) ?? false;
  // Fork (UX list A4): the alerts stand on their own, also while the overview loads or fails.
  const showsAlerts = useViewerIsOwnerOrAdmin(selectedCompanyId) === true;

  if (!selectedCompanyId || departmentsQuery.isLoading) {
    return <PageSkeleton />;
  }

  if (departmentsQuery.isError) {
    return <EmptyState icon={Inbox} title={t("agentWork.loadError")} message={errorText(departmentsQuery.error)} />;
  }

  const roomSelectId = "agent-work-room";
  const viewLabelId = "agent-work-view-label";

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      {!enabled ? <RoomlessBand companyId={companyId} /> : null}
      <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="text-2xl font-semibold text-foreground">{t("agentWork.title")}</h1>
          <p className="text-sm text-muted-foreground">{summary ?? t("agentWork.subtitle")}</p>
          {data ? (
            <p className="text-xs text-muted-foreground">
              {t("agentWork.refresh", { time: formatClock(data.generatedAt, language) })}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/agents">
              <Users aria-hidden="true" />
              {t("agentWork.links.agents")}
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to="/decision-center">
              <BadgeCheck aria-hidden="true" />
              {t("agentWork.links.decisionCenter")}
            </Link>
          </Button>
        </div>
      </header>

      <div className="flex flex-wrap items-end justify-between gap-3">
        {view === "flow" || !enabled ? (
          <span />
        ) : (
          <div className="flex items-center gap-2 text-sm">
            <label htmlFor={roomSelectId} className="text-muted-foreground">
              {t("agentWork.filters.room")}
            </label>
            <NativeSelect
              id={roomSelectId}
              className="w-auto min-w-40"
              value={roomFilter}
              onChange={(event) => setRoomKey(event.target.value)}
            >
              <option value={ALL_ROOMS}>{t("agentWork.filters.allRooms")}</option>
              {rooms.map((room) => (
                <option key={room.id} value={room.key}>
                  {room.name}
                </option>
              ))}
              {hasRoomlessAgents ? <option value={NO_ROOM}>{t("agentWork.filters.noRoom")}</option> : null}
            </NativeSelect>
          </div>
        )}
        <div className="flex w-full flex-col gap-2 text-sm text-muted-foreground sm:w-auto sm:flex-row sm:items-center">
          <span id={viewLabelId}>{t("agentWork.filters.view")}</span>
          <div role="group" aria-labelledby={viewLabelId} className="flex gap-0.5 rounded-lg bg-muted p-0.5">
            {AGENT_WORK_VIEWS.map((key) => {
              const active = key === view;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setView(key)}
                  className={cn(
                    "min-h-11 flex-1 rounded-md border px-3 text-sm font-medium leading-tight text-foreground transition-colors sm:min-h-9 sm:flex-none",
                    active ? "border-border bg-background" : "border-transparent hover:bg-background/60",
                  )}
                >
                  {t(`agentWork.views.${key}`)}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
          {workQuery.isError ? (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
              <span>
                {t("agentWork.loadError")} {t("agentWork.loadErrorDetail", { message: errorText(workQuery.error) })}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => void workQuery.refetch()}>
                {t("common.retry")}
              </Button>
            </div>
          ) : null}
          {workQuery.isLoading ? <PageSkeleton /> : null}
          {data ? (
            data.agents.length === 0 ? (
              <EmptyState icon={Bot} title={t("agentWork.agents.noAgentsTitle")} message={t("agentWork.agents.noAgentsText")} />
            ) : view === "flow" ? (
              <FlowView flow={data.flow} agents={data.agents} now={now} />
            ) : agents.length === 0 ? (
              <EmptyState icon={Bot} title={t("agentWork.agents.emptyTitle")} message={t("agentWork.agents.emptyText")} />
            ) : view === "timeline" ? (
              <TimelineView agents={agents} windowStart={data.window.start} now={now} roomless={!enabled} />
            ) : (
              <AgentsView agents={agents} now={now} roomless={!enabled} />
            )
          ) : null}
        </div>

        {data || showsAlerts ? (
          <aside className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
            <SystemAlertsSection companyId={companyId} />
            {data ? <FlowRail data={data} now={now} /> : null}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
