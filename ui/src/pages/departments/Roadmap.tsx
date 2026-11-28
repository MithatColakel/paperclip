import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarRange, Inbox, List, Map as MapIcon } from "lucide-react";
import type { RoadmapItemKind, RoadmapItemSummary } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Link, useSearchParams } from "@/lib/router";
import { departmentsApi } from "../../api/departments";
import { roadmapApi, roadmapKeys } from "../../api/roadmap";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { cn, projectUrl } from "../../lib/utils";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { NewPlanDialog } from "../../components/departments/roadmap/NewPlanDialog";
import { RoadmapListView } from "../../components/departments/roadmap/RoadmapListView";
import { RoadmapPlanRow } from "../../components/departments/roadmap/RoadmapPlanRow";
import { RoadmapStatusPill, StatusSwatch } from "../../components/departments/roadmap/RoadmapStatusPill";
import { RoadmapTimeline, RoomDot } from "../../components/departments/roadmap/RoadmapTimeline";
import { RoadmapUnassigned } from "../../components/departments/roadmap/RoadmapUnassigned";
import { planName, roadmapLocale, useLaneName, useRoadmapDates } from "../../components/departments/roadmap/roadmap-format";
import {
  barGeometry,
  buildLanes,
  dayToIso,
  dependencyPairs,
  filterByRoom,
  isPlanOver,
  layoutLane,
  localDayNumber,
  planSpan,
  planTimelineRange,
  upcomingEvents,
} from "../../components/departments/roadmap/roadmap-model";
import { useRoadmapHref } from "../../components/departments/roadmap/roadmap-links";
import { STATUS_TONES } from "../../components/departments/roadmap/roadmap-status";
import { countByRoom, orderReleaseRows, unassignedGroups } from "../../components/departments/roadmap/roadmap-work";
// Fork (UI tour A3): the roadmap works without rooms (product rows only), with a one-line band.
import { RoomlessBand } from "../../components/departments/setup/RoomlessBand";

type RoadmapView = "timeline" | "list";

function PlanLink({ item, fullTitle = false }: { item: RoadmapItemSummary; fullTitle?: boolean }) {
  const roadmapHref = useRoadmapHref();
  return (
    <Link to={roadmapHref(item.id)} className="font-medium text-foreground underline-offset-4 hover:underline">
      {/* Inside a product lane the bare version is enough; elsewhere the plan's one name (plan §7.11.3). */}
      {fullTitle ? item.displayLabel ?? item.title : planName(item)}
    </Link>
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

const chipClassName = (active: boolean) =>
  cn(
    "inline-flex min-h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors",
    active ? "border-foreground bg-foreground text-background" : "border-border bg-background text-foreground hover:bg-accent",
  );

/** Yol haritası: releases per product and campaigns per room on one timeline. */
export function Roadmap() {
  const { t, i18n } = useForkTranslation();
  const dates = useRoadmapDates();
  const laneName = useLaneName();
  const roadmapHref = useRoadmapHref();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const [searchParams, setSearchParams] = useSearchParams();
  const [dialogKind, setDialogKind] = useState<RoadmapItemKind | null>(null);
  // Fork (roadmap B5): "Yeni sürüm aç" under a product's tasks opens the dialog with that product chosen.
  const [dialogProjectId, setDialogProjectId] = useState<string | null>(null);
  const view: RoadmapView = searchParams.get("view") === "list" ? "list" : "timeline";
  const roomKey = searchParams.get("room") ?? "all";

  useEffect(() => {
    setBreadcrumbs([{ label: t("roadmap.title") }]);
  }, [setBreadcrumbs, t]);

  const companyId = selectedCompanyId ?? "";
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  // Roadmap B3: estimated days are counted in the viewer's time zone, like the timeline's "today".
  const timeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
    } catch {
      return null;
    }
  }, []);
  const roadmapQuery = useQuery({
    // Roadmap B4–B5: the page names each release's tasks and waiting tasks, and the tasks with no release.
    queryKey: roadmapKeys.listWithTasks(companyId),
    queryFn: () => roadmapApi.list(companyId, { includeTasks: true, timeZone }),
    enabled: Boolean(selectedCompanyId),
  });

  const departments = useMemo(
    () => (departmentsQuery.data?.departments ?? []).filter((department) => !department.archivedAt),
    [departmentsQuery.data],
  );
  const items = useMemo(() => roadmapQuery.data?.items ?? [], [roadmapQuery.data]);
  const today = useMemo(() => localDayNumber(new Date()), []);
  const selectedRoom = departments.find((department) => department.key === roomKey) ?? null;

  const model = useMemo(() => {
    const collator = new Intl.Collator(roadmapLocale(i18n.language));
    // Every room shares one range, so switching rooms never moves the weeks.
    const range = planTimelineRange(items, today);
    // Roadmap B2: a release with no room of its own is filtered and counted under its product's room.
    const visible = filterByRoom(items, selectedRoom?.id ?? "all");
    const layouts = buildLanes(visible, departments, collator).map((lane) => layoutLane(lane, range));
    return {
      range,
      visible,
      layouts,
      undated: layouts.flatMap((layout) => layout.undated.map((item) => ({ item, lane: layout.lane }))),
      upcoming: upcomingEvents(visible, today),
      dependencies: dependencyPairs(items).filter(
        (pair) =>
          !selectedRoom || pair.before.department?.id === selectedRoom.id || pair.after.department?.id === selectedRoom.id,
      ),
      // Roadmap B4: the releases of the view as rows with their flow, tasks and waits: every running
      // release, and a released or cancelled one while it is on the timeline (the list view has them all).
      releases: orderReleaseRows(
        visible.filter((item) => {
          if (!isPlanOver(item)) return true;
          const span = planSpan(item);
          return span !== null && barGeometry(span, range) !== null;
        }),
      ),
      // Roadmap B5: products with open tasks outside a release, for the room filter, in room order.
      unassignedProducts: roadmapQuery.data?.unassignedTasks
        ? unassignedGroups(roadmapQuery.data.unassignedTasks, departments, selectedRoom?.id ?? "all", collator)
        : null,
    };
  }, [items, departments, selectedRoom, today, i18n.language, roadmapQuery.data]);

  const setParam = (key: "view" | "room", value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value === null) next.delete(key);
    else next.set(key, value);
    setSearchParams(next, { replace: true });
  };

  const openDialog = (kind: RoadmapItemKind, projectId: string | null = null) => {
    setDialogProjectId(projectId);
    setDialogKind(kind);
  };

  if (!selectedCompanyId || departmentsQuery.isLoading) {
    return <PageSkeleton />;
  }

  if (departmentsQuery.isError) {
    return (
      <EmptyState
        icon={Inbox}
        title={t("roadmap.loadError")}
        message={errorMessage(departmentsQuery.error)}
        action={t("common.retry")}
        onAction={() => void departmentsQuery.refetch()}
        hideActionIcon
      />
    );
  }

  // The range can reach into another year; then both ends name their year.
  const crossesYear = dayToIso(model.range.start).slice(0, 4) !== dayToIso(model.range.end - 1).slice(0, 4);
  const rangeDay = crossesYear ? dates.shortWithYear : dates.short;
  const rangeText = t("roadmap.dateRange", {
    from: rangeDay(model.range.start),
    to: rangeDay(model.range.end - 1),
  });
  const unassigned = roadmapQuery.data?.unassignedOpenTasks ?? [];
  // Roadmap B2: the All view names each plan's room (UI tour A3: no room column without rooms).
  const showRoom = enabled && selectedRoom === null;

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      {!enabled ? <RoomlessBand companyId={companyId} /> : null}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-2xl font-semibold text-foreground">{t("roadmap.title")}</h1>
          <p className="text-sm text-muted-foreground">
            {[t("roadmap.subtitle"), rangeText, t("roadmap.planCount", { count: model.visible.length })].join(" · ")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {/* A campaign belongs to a room, so it waits for the rooms (UI tour A3). */}
          {enabled ? (
            <Button type="button" variant="outline" className="h-11 sm:h-10" onClick={() => openDialog("campaign")}>
              {t("roadmap.newCampaign")}
            </Button>
          ) : null}
          <Button type="button" className="h-11 sm:h-10" onClick={() => openDialog("release")}>
            {t("roadmap.newRelease")}
          </Button>
        </div>
      </header>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {enabled ? (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("roadmap.roomFilter")}>
          <span className="text-xs font-medium text-muted-foreground">{t("roadmap.roomFilter")}</span>
          <button
            type="button"
            aria-pressed={selectedRoom === null}
            className={chipClassName(selectedRoom === null)}
            onClick={() => setParam("room", null)}
          >
            {t("roadmap.allRooms")}
            <span className="font-semibold">{countByRoom(items, null)}</span>
          </button>
          {departments.map((department) => {
            const active = selectedRoom?.id === department.id;
            return (
              <button
                key={department.id}
                type="button"
                aria-pressed={active}
                className={chipClassName(active)}
                onClick={() => setParam("room", department.key)}
              >
                <RoomDot color={department.color} />
                {department.name}
                <span className="font-semibold">{countByRoom(items, department.id)}</span>
              </button>
            );
          })}
        </div>
        ) : (
          <span />
        )}
        <div className="flex gap-1 self-start rounded-lg bg-muted p-1" role="group" aria-label={t("roadmap.viewLabel")}>
          {(
            [
              ["timeline", CalendarRange],
              ["list", List],
            ] as const
          ).map(([key, Icon]) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => setParam("view", key === "timeline" ? null : key)}
              className={cn(
                "inline-flex min-h-9 items-center gap-2 rounded-md px-3 text-sm font-medium transition-colors",
                view === key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon aria-hidden="true" className="size-4" />
              {t(`roadmap.views.${key}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <span className="font-medium">{t("roadmap.legendTitle")}</span>
        {STATUS_TONES.map((tone) => (
          <span key={tone} className="inline-flex items-center gap-1.5">
            <StatusSwatch tone={tone} />
            {t(`roadmap.legend.${tone}`)}
          </span>
        ))}
        {/* Roadmap B3: dates taken from tasks or estimated have a dashed edge. */}
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="inline-block h-3 w-5 shrink-0 rounded-sm border border-dashed border-foreground"
            data-estimate-swatch=""
          />
          {t("roadmap.estimate.legend")}
        </span>
      </div>

      {roadmapQuery.isLoading ? <PageSkeleton /> : null}
      {roadmapQuery.isError ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-border bg-card p-5">
          <p className="text-sm font-medium text-destructive">{t("roadmap.loadError")}</p>
          <p className="text-sm text-muted-foreground">{errorMessage(roadmapQuery.error)}</p>
          <Button type="button" variant="outline" onClick={() => void roadmapQuery.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : null}

      {roadmapQuery.isSuccess && items.length === 0 ? (
        <EmptyState
          icon={MapIcon}
          title={t("roadmap.emptyTitle")}
          message={enabled ? t("roadmap.emptyText") : t("nav2.roadmapEmpty")}
        />
      ) : null}
      {roadmapQuery.isSuccess && items.length > 0 && model.visible.length === 0 ? (
        <EmptyState icon={MapIcon} title={t("roadmap.emptyRoomTitle")} message={t("roadmap.emptyRoomText")} />
      ) : null}

      {roadmapQuery.isSuccess && model.layouts.length > 0 ? (
        view === "timeline" ? (
          <RoadmapTimeline layouts={model.layouts} range={model.range} />
        ) : (
          <RoadmapListView layouts={model.layouts} showRoom={showRoom} />
        )
      ) : null}

      {roadmapQuery.isSuccess && view === "timeline" && model.undated.length > 0 ? (
        <section aria-labelledby="roadmap-undated" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
          <h2 id="roadmap-undated" className="text-sm font-semibold text-foreground">
            {t("roadmap.undatedTitle")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("roadmap.undatedText")}</p>
          <ul className="flex flex-col">
            {model.undated.map(({ item, lane }) => {
              // Why a release has no dates on the timeline: cancelled ones are never estimated; others have no task.
              const reason =
                item.kind !== "release"
                  ? null
                  : item.status === "cancelled"
                    ? t("roadmap.undatedReason.cancelled")
                    : item.issueCounts.total === 0
                      ? t("roadmap.undatedReason.noTasks")
                      : null;
              return (
                <li key={item.id} className="flex flex-wrap items-center gap-2 border-t border-border py-2 text-sm first:border-t-0">
                  <PlanLink item={item} />
                  <RoadmapStatusPill status={item.status} />
                  <span className="text-xs text-muted-foreground">{[laneName(lane), reason].filter(Boolean).join(" · ")}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {roadmapQuery.isSuccess && view === "timeline" && model.releases.length > 0 ? (
        <section
          aria-labelledby="roadmap-releases"
          className="flex flex-col gap-1 rounded-xl border border-border bg-card px-4 pt-4 pb-1"
        >
          <h2 id="roadmap-releases" className="text-sm font-semibold text-foreground">
            {t("roadmap.work.title")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("roadmap.work.text")}</p>
          <ul className="flex flex-col">
            {model.releases.map((item) => (
              <RoadmapPlanRow key={item.id} item={item} showRoom={showRoom} />
            ))}
          </ul>
        </section>
      ) : null}

      {roadmapQuery.isSuccess ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <section aria-labelledby="roadmap-next-days" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
            <h2 id="roadmap-next-days" className="text-sm font-semibold text-foreground">
              {t("roadmap.nextDays.title")}
            </h2>
            {model.upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("roadmap.nextDays.empty")}</p>
            ) : (
              <ul className="flex flex-col">
                {model.upcoming.map((event) => (
                  <li
                    key={`${event.item.id}:${event.kind}`}
                    className="flex gap-3 border-t border-border py-2 text-sm first:border-t-0"
                  >
                    <span className="w-16 shrink-0 text-muted-foreground">{dates.weekday(event.day)}</span>
                    <Link
                      to={roadmapHref(event.item.id)}
                      className="min-w-0 text-foreground underline-offset-4 hover:underline"
                    >
                      {t(`roadmap.nextDays.${event.kind}`, { name: event.item.title })}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {model.dependencies.length > 0 ? (
            <section aria-labelledby="roadmap-dependencies" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
              <h2 id="roadmap-dependencies" className="text-sm font-semibold text-foreground">
                {t("roadmap.dependencies.title")}
              </h2>
              <p className="text-xs text-muted-foreground">{t("roadmap.dependencies.text")}</p>
              <ul className="flex flex-col">
                {model.dependencies.map((pair) => (
                  <li
                    key={`${pair.before.id}:${pair.after.id}`}
                    className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border py-2 text-sm first:border-t-0"
                  >
                    <PlanLink item={pair.after} fullTitle />
                    <span className="text-muted-foreground">{t("roadmap.dependencies.waitsFor")}</span>
                    <PlanLink item={pair.before} fullTitle />
                    {pair.conflict ? (
                      <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
                        {t("roadmap.dependencies.conflict")}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="roadmap-row-rule" className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4">
            <h2 id="roadmap-row-rule" className="text-sm font-semibold text-foreground">
              {t("roadmap.rowRule.title")}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">{t("roadmap.rowRule.text")}</p>
            <p className="text-xs text-muted-foreground">{t("roadmap.rowRule.note")}</p>
          </section>
        </div>
      ) : null}

      {roadmapQuery.isSuccess && model.unassignedProducts ? (
        <RoadmapUnassigned
          companyId={companyId}
          products={model.unassignedProducts}
          plans={items}
          showRoom={showRoom}
          roomless={!enabled}
          onNewRelease={(projectId) => openDialog("release", projectId)}
        />
      ) : null}

      {/* Without company-wide task access the list gives counts only: the products as chips, as before. */}
      {roadmapQuery.isSuccess && !model.unassignedProducts ? (
        <section aria-labelledby="roadmap-unassigned" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
          <h2 id="roadmap-unassigned" className="text-sm font-semibold text-foreground">
            {t("roadmap.unassigned.title")}
          </h2>
          <p className="text-xs text-muted-foreground">{t("roadmap.unassigned.text")}</p>
          {unassigned.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("roadmap.unassigned.none")}</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {unassigned.map((entry) => {
                const name = entry.projectName ?? t("roadmap.unassigned.noProduct");
                const count = t("roadmap.unassigned.count", { count: entry.count });
                return (
                  <li key={entry.projectId ?? "none"}>
                    {entry.projectId ? (
                      <Link
                        to={`${projectUrl({ id: entry.projectId, name: entry.projectName })}/issues`}
                        className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border bg-background px-3.5 text-sm text-foreground hover:bg-accent"
                      >
                        {name}
                        <span className="font-semibold">{count}</span>
                      </Link>
                    ) : (
                      <span className="inline-flex min-h-9 items-center gap-2 rounded-full border border-border bg-background px-3.5 text-sm text-foreground">
                        {name}
                        <span className="font-semibold">{count}</span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      <NewPlanDialog
        kind={dialogKind}
        onClose={() => {
          setDialogKind(null);
          setDialogProjectId(null);
        }}
        companyId={companyId}
        departments={departments}
        categoryRoutes={departmentsQuery.data?.categoryRoutes ?? {}}
        plans={items}
        initialProjectId={dialogProjectId}
        // Roadmap B5: a release opened for a product's tasks keeps the viewer here, to put the tasks into it.
        stayOnCreate={dialogProjectId !== null}
      />
    </div>
  );
}
