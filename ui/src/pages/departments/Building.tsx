import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, Network } from "lucide-react";
import { Link } from "@/lib/router";
import { agentsApi } from "../../api/agents";
import { authApi } from "../../api/auth";
import { departmentsApi } from "../../api/departments";
import { heartbeatsApi } from "../../api/heartbeats";
import { roomsApi, roomsKeys } from "../../api/rooms";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { RoomCard } from "../../components/departments/rooms/RoomCard";
import { AgentStatusDot } from "../../components/departments/rooms/RoomVisuals";
import { SectionError } from "../../components/departments/rooms/SectionError";
// Fork (chat lane, plan §7.13): ask the coordinator straight from the Building.
import { AskCoordinatorCard } from "../../components/departments/chat/AskCoordinatorCard";
// Fork (UI tour B5): "Takipte" — approved work that has not moved for a day.
import { FollowUpChip } from "../../components/departments/decisions/FollowUpChip";
// Fork (UI tour A1, A3): Bina also opens without rooms (the setup guide stands in their place) and without agents.
import { RoomsSetupGuide } from "../../components/departments/setup/RoomsSetupGuide";
import { FirstAgentCard } from "../../components/departments/setup/FirstAgentCard";
import {
  agentDisplayStatus,
  computeRoomHighlight,
  distinctPeopleCount,
  distinctRoomAgentCount,
  firstNameOf,
  greetingPeriod,
  localeFor,
  releasesReady,
  roomAgentsWithLead,
  roomRunningCount,
  runningAgentIds,
  startOfDay,
  type AgentDisplayStatus,
} from "../../components/departments/rooms/room-helpers";
import { BuildingKpis } from "./building/BuildingKpis";
import { DecisionSummary } from "./building/DecisionSummary";
import { RunningNow, type AgentRoomRef } from "./building/RunningNow";
import { ThisWeek } from "./building/ThisWeek";
import { useNow } from "./building/useNow";

const LEGEND_STATUSES: AgentDisplayStatus[] = ["running", "idle", "paused", "error"];

/** Below the `lg` breakpoint the right rail stacks under the rooms. */
const STACKED_LAYOUT_QUERY = "(max-width: 63.99rem)";

function stackedNow(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    && window.matchMedia(STACKED_LAYOUT_QUERY).matches;
}

/** True while the page is one column (phones and narrow windows). */
function useStackedLayout(): boolean {
  const [stacked, setStacked] = useState(stackedNow);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(STACKED_LAYOUT_QUERY);
    const onChange = () => setStacked(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);
  return stacked;
}

/** Bina: the signed-in person's decisions, every room, this week's dates and who is working now. */
export function Building() {
  const { t, i18n } = useForkTranslation();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const now = useNow();
  // Fork (chat lane): the ask card sits in the right rail, and at the top when the page is one column.
  const stacked = useStackedLayout();
  // The page keeps the typed question, so moving the card across the breakpoint does not lose it.
  const [askDraft, setAskDraft] = useState("");

  useEffect(() => {
    setBreadcrumbs([{ label: t("building.title") }]);
  }, [setBreadcrumbs, t]);

  const companyId = selectedCompanyId ?? "";
  const hasCompany = Boolean(selectedCompanyId);
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: hasCompany,
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  // UI tour A1: decisions, agents, running work and this week's dates read the same with or without rooms.
  const ready = hasCompany;

  const sessionQuery = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
  });
  const mineQuery = useQuery({
    queryKey: queryKeys.departments.decisionCenter(companyId, "mine"),
    queryFn: () => departmentsApi.decisionCenter(companyId, "mine"),
    enabled: ready,
  });
  const liveRunsQuery = useQuery({
    queryKey: queryKeys.liveRuns(companyId),
    queryFn: () => heartbeatsApi.liveRunsForCompany(companyId),
    enabled: ready,
  });
  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    enabled: ready,
  });
  const roadmapQuery = useQuery({
    queryKey: roomsKeys.roadmap(companyId),
    queryFn: () => roomsApi.roadmap(companyId),
    enabled: ready,
  });

  const departments = useMemo(() => departmentsQuery.data?.departments ?? [], [departmentsQuery.data]);
  const roadmapItems = useMemo(() => roadmapQuery.data?.items ?? [], [roadmapQuery.data]);
  // A failed request with nothing loaded yet: show that it failed, never a zero or "none".
  const decisionsFailed = mineQuery.isError && !mineQuery.data;
  const agentsFailed = agentsQuery.isError && !agentsQuery.data;
  const roadmapFailed = roadmapQuery.isError && !roadmapQuery.data;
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
  const roomByAgent = useMemo(() => {
    const map = new Map<string, AgentRoomRef>();
    for (const department of departments) {
      for (const agent of roomAgentsWithLead(department)) {
        if (!map.has(agent.id)) map.set(agent.id, { key: department.key, name: department.name, color: department.color });
      }
    }
    return map;
  }, [departments]);
  const roomOfAgent = useCallback((agentId: string) => roomByAgent.get(agentId) ?? null, [roomByAgent]);
  const agentStatuses = useMemo(() => {
    if (!agentsQuery.data) return null;
    return agentsQuery.data
      .filter((agent) => agent.status !== "terminated")
      .map((agent) => agentDisplayStatus(agent.status, running?.has(agent.id) ?? false));
  }, [agentsQuery.data, running]);
  const today = startOfDay(now);

  if (!selectedCompanyId || departmentsQuery.isLoading) {
    return <PageSkeleton variant="dashboard" />;
  }

  if (departmentsQuery.isError) {
    return (
      <EmptyState
        icon={Building2}
        title={t("building.loadError")}
        message={departmentsQuery.error instanceof Error ? departmentsQuery.error.message : ""}
        action={t("common.retry")}
        hideActionIcon
        onAction={() => void departmentsQuery.refetch()}
      />
    );
  }

  // UI tour A1: a company with no agents (shut-down ones do not count) is offered the first one.
  const noAgents = agentsQuery.data !== undefined && agentsQuery.data.every((agent) => agent.status === "terminated");

  const firstName = firstNameOf(sessionQuery.data?.user?.name);
  const period = greetingPeriod(now);
  const greeting = firstName
    ? t(`building.greeting.${period}`, { name: firstName })
    : t(`building.greeting.${period}NoName`);
  // When the rooms and my decisions were last read (both refresh on their own).
  const lastRead = Math.max(departmentsQuery.dataUpdatedAt, mineQuery.dataUpdatedAt);
  const updatedAt = lastRead
    ? new Intl.DateTimeFormat(localeFor(i18n.language), { hour: "2-digit", minute: "2-digit" }).format(new Date(lastRead))
    : null;
  const dateText = new Intl.DateTimeFormat(localeFor(i18n.language), {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(now);

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      <header className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">{dateText}</span>
        <h1 className="text-2xl font-semibold text-foreground">{greeting}</h1>
        <p className="text-sm text-muted-foreground">
          {t("building.subtitle")}
          {updatedAt ? <span className="whitespace-nowrap"> · {t("building.updatedAt", { time: updatedAt })}</span> : null}
        </p>
      </header>

      {noAgents ? <FirstAgentCard companyId={companyId} /> : null}

      {stacked ? <AskCoordinatorCard draft={askDraft} onDraftChange={setAskDraft} /> : null}

      <FollowUpChip companyId={companyId} />

      <DecisionSummary
        data={mineQuery.data}
        isLoading={mineQuery.isLoading}
        error={mineQuery.error}
        onRetry={() => void mineQuery.refetch()}
        now={now}
        roomless={!enabled}
      />

      <BuildingKpis
        decisions={mineQuery.data}
        decisionsLoading={mineQuery.isLoading}
        decisionsFailed={decisionsFailed}
        departments={departments}
        totals={departmentsQuery.data?.totals}
        agentStatuses={agentStatuses}
        agentsFailed={agentsFailed}
        readyReleases={roadmapQuery.data ? releasesReady(roadmapItems) : null}
        releasesFailed={roadmapFailed}
        now={now}
        roomless={!enabled}
      />

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-8">
          {/* UI tour A3: without rooms the setup guide stands where the rooms go. */}
          {!enabled ? <RoomsSetupGuide companyId={companyId} /> : (
          <section aria-labelledby="building-rooms-title" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 id="building-rooms-title" className="text-base font-semibold text-foreground">
                  {t("building.rooms.title")}
                </h2>
                <span className="text-sm text-muted-foreground">
                  {[
                    t("building.rooms.roomCount", { count: departments.length }),
                    t("building.rooms.agentCount", { count: distinctRoomAgentCount(departments) }),
                    t("building.rooms.peopleCount", { count: distinctPeopleCount(departments) }),
                  ].join(" · ")}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
                <ul className="flex flex-wrap items-center gap-3" aria-label={t("building.rooms.legend")}>
                  {LEGEND_STATUSES.map((status) => (
                    <li key={status} className="inline-flex items-center gap-1.5">
                      <AgentStatusDot status={status} />
                      {t(`rooms.agentStatus.${status}`)}
                    </li>
                  ))}
                </ul>
                <Link
                  to="/org"
                  className="inline-flex items-center gap-1.5 font-medium text-foreground underline-offset-4 hover:underline"
                >
                  <Network aria-hidden="true" className="size-4" />
                  {t("building.rooms.orgChart")}
                </Link>
              </div>
            </div>
            {agentsQuery.isError ? (
              <SectionError
                title={t("building.sectionError")}
                error={agentsQuery.error}
                onRetry={() => void agentsQuery.refetch()}
              />
            ) : null}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {departments.map((department) => (
                <RoomCard
                  key={department.id}
                  room={department}
                  highlight={roadmapQuery.data ? computeRoomHighlight(department, roadmapItems, today) : null}
                  highlightFailed={roadmapFailed}
                  runningCount={roomRunningCount(department, running)}
                  statusOf={statusOf}
                  urlKeyOf={urlKeyOf}
                />
              ))}
            </div>
          </section>
          )}

          <RunningNow
            runs={liveRunsQuery.data}
            isLoading={liveRunsQuery.isLoading}
            error={liveRunsQuery.error}
            onRetry={() => void liveRunsQuery.refetch()}
            roomOfAgent={roomOfAgent}
            urlKeyOf={urlKeyOf}
            now={now}
          />
        </div>

        <aside className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
          {stacked ? null : <AskCoordinatorCard draft={askDraft} onDraftChange={setAskDraft} />}
          {roadmapQuery.isLoading ? (
            <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
              {t("common.loading")}
            </p>
          ) : roadmapQuery.isError ? (
            <SectionError
              title={t("building.sectionError")}
              error={roadmapQuery.error}
              onRetry={() => void roadmapQuery.refetch()}
            />
          ) : (
            <ThisWeek items={roadmapItems} now={now} />
          )}
        </aside>
      </div>
    </div>
  );
}
