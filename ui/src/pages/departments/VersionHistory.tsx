import { useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { History, Inbox, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link, useNavigate, useParams } from "@/lib/router";
import { ApiError } from "../../api/client";
import { departmentsApi } from "../../api/departments";
import { releaseKeys, releasesApi } from "../../api/releases";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { projectUrl } from "../../lib/utils";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { RoomChip } from "../../components/departments/RoomChip";
import { RoadmapStatusPill } from "../../components/departments/roadmap/RoadmapStatusPill";
import { companyIdentifierTest } from "../../components/departments/roadmap/release-notes-model";
import { useRoadmapDates } from "../../components/departments/roadmap/roadmap-format";
import { useRoadmapHref, versionHistoryPath } from "../../components/departments/roadmap/roadmap-links";
import { dayNumber } from "../../components/departments/roadmap/roadmap-model";
import { ReleasedVersionCard } from "./versions/ReleasedVersionCard";
import { isProjectId, isStorePlatform, moreUpcoming } from "./versions/version-history-model";
// Fork (UI tour A3): a product's versions open without rooms too, with a one-line band.
import { RoomlessBand } from "../../components/departments/setup/RoomlessBand";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

/** Standalone links: 44px tall on touch screens, 24px at least elsewhere (WCAG target size). */
const linkClassName =
  "inline-flex min-h-11 items-center font-medium text-foreground underline-offset-4 hover:underline sm:min-h-6";

/** A product's released versions, newest first, with their notes, and the releases that come next. */
export function VersionHistory() {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  const roadmapHref = useRoadmapHref();
  const navigate = useNavigate();
  const { projectId = "", companyPrefix: routePrefix = "" } = useParams<{ projectId: string; companyPrefix?: string }>();
  const { companies, selectedCompanyId, setSelectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  // Product ids are UUIDs; anything else cannot be a product, so it is "not found" without asking the server.
  const validId = isProjectId(projectId);

  const companyId = selectedCompanyId ?? "";
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  const historyQuery = useQuery({
    queryKey: releaseKeys.versions(projectId),
    queryFn: () => releasesApi.versionHistory(projectId),
    enabled: validId,
    // A 4xx answer (not found, no access) will not change on a second try.
    retry: (failureCount, error) =>
      !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 2,
  });
  const history = historyQuery.data;
  const historyCompany = history ? companies.find((company) => company.id === history.companyId) ?? null : null;
  const foreignCompany = Boolean(history && selectedCompanyId && history.companyId !== selectedCompanyId);
  const taskIdentifiers = useMemo(
    () => companyIdentifierTest((historyCompany ?? companies.find((company) => company.id === selectedCompanyId))?.issuePrefix),
    [historyCompany, companies, selectedCompanyId],
  );

  useEffect(() => {
    setBreadcrumbs([
      { label: t("roadmap.title"), href: roadmapHref() },
      ...(history ? [{ label: history.project.name }] : []),
      { label: t("roadmap.versions.title") },
    ]);
  }, [setBreadcrumbs, t, history, roadmapHref]);

  useEffect(() => {
    // A product opened under another company's address moves to its own company (like a plan page).
    if (!history || !historyCompany || !selectedCompanyId || history.companyId === selectedCompanyId) return;
    if (routePrefix.toUpperCase() !== historyCompany.issuePrefix.toUpperCase()) {
      navigate(versionHistoryPath(history.project.id, historyCompany.issuePrefix), { replace: true });
      return;
    }
    setSelectedCompanyId(history.companyId, { source: "route_sync" });
  }, [history, historyCompany, routePrefix, selectedCompanyId, setSelectedCompanyId, navigate]);

  if (!selectedCompanyId || departmentsQuery.isLoading || (validId && historyQuery.isLoading)) {
    return <PageSkeleton variant="detail" />;
  }

  if (departmentsQuery.isError) {
    return (
      <EmptyState
        icon={Inbox}
        title={t("roadmap.versions.loadError")}
        message={errorMessage(departmentsQuery.error)}
        action={t("common.retry")}
        onAction={() => void departmentsQuery.refetch()}
        hideActionIcon
      />
    );
  }

  if (foreignCompany && historyCompany) return <PageSkeleton variant="detail" />;

  if (!validId || historyQuery.isError || !history || foreignCompany) {
    const notFound =
      !validId || foreignCompany || (historyQuery.error instanceof ApiError && historyQuery.error.status === 404);
    return (
      <div className="flex flex-col items-center gap-4 p-6 md:p-8">
        <EmptyState
          icon={notFound ? SearchX : Inbox}
          title={notFound ? t("roadmap.versions.notFoundTitle") : t("roadmap.versions.loadError")}
          message={notFound ? t("roadmap.versions.notFoundText") : errorMessage(historyQuery.error)}
        />
        <div className="flex flex-wrap items-center justify-center gap-2">
          {!notFound ? (
            <Button type="button" variant="outline" onClick={() => void historyQuery.refetch()}>
              {t("common.retry")}
            </Button>
          ) : null}
          <Button asChild variant="ghost">
            <Link to={roadmapHref()}>{t("roadmap.item.back")}</Link>
          </Button>
        </div>
      </div>
    );
  }

  const latest = history.released[0] ?? null;
  const next = history.upcoming[0] ?? null;
  const more = moreUpcoming(history.upcomingTotal, history.upcoming.length);

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      {!enabled ? <RoomlessBand companyId={history.companyId} /> : null}
      <header className="flex flex-col gap-2">
        {history.project.department ? (
          <div className="flex flex-wrap items-center gap-2">
            <RoomChip name={history.project.department.name} color={history.project.department.color} />
          </div>
        ) : null}
        <h1 className="text-2xl font-semibold text-foreground">{history.project.name}</h1>
        <p className="text-sm text-muted-foreground">{t("roadmap.versions.subtitle")}</p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-foreground">
          <span>
            {latest
              ? t(isStorePlatform(latest.platform) ? "roadmap.versions.inStore" : "roadmap.versions.live", {
                version: latest.versionLabel,
              })
              : t("roadmap.versions.notReleased")}
          </span>
          {next ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              <span aria-hidden="true">·</span>
              <span>{t("roadmap.versions.next", { version: next.versionLabel })}</span>
              <RoadmapStatusPill status={next.status} />
            </span>
          ) : null}
          <span className="inline-flex items-center gap-2 text-muted-foreground">
            <span aria-hidden="true">·</span>
            {t("roadmap.versions.releasedCount", { count: history.releasedTotal })}
          </span>
        </p>
        <p className="flex flex-wrap gap-x-4 text-sm">
          <Link to={roadmapHref()} className={linkClassName}>
            {t("roadmap.item.back")}
          </Link>
          <Link to={projectUrl({ id: history.project.id, name: history.project.name })} className={linkClassName}>
            {t("roadmap.versions.productPage")}
          </Link>
        </p>
      </header>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <section aria-labelledby="versions-released" className="flex min-w-0 flex-1 flex-col gap-4">
          <h2 id="versions-released" className="text-sm font-semibold text-foreground">
            {t("roadmap.versions.released")}
          </h2>
          {history.released.length === 0 ? (
            <div className="rounded-xl border border-border bg-card">
              <EmptyState icon={History} title={t("roadmap.versions.emptyTitle")} message={t("roadmap.versions.emptyText")} />
            </div>
          ) : (
            <ol className="flex flex-col gap-4">
              {history.released.map((release) => (
                <li key={release.id}>
                  <ReleasedVersionCard release={release} taskIdentifiers={taskIdentifiers} />
                </li>
              ))}
            </ol>
          )}
          {history.releasedTotal > history.released.length ? (
            <p className="text-xs text-muted-foreground">
              {t("roadmap.versions.moreReleased", { shown: history.released.length, total: history.releasedTotal })}
            </p>
          ) : null}
        </section>

        <aside aria-labelledby="versions-upcoming" className="flex w-full flex-col gap-2 rounded-xl border border-border bg-card p-4 lg:w-80 lg:shrink-0">
          <h2 id="versions-upcoming" className="text-sm font-semibold text-foreground">
            {t("roadmap.versions.upcoming")}
          </h2>
          {history.upcoming.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("roadmap.versions.upcomingNone")}</p>
          ) : (
            <ul className="flex flex-col">
              {history.upcoming.map((release) => {
                const target = dayNumber(release.targetDate);
                return (
                  <li key={release.id} className="flex flex-col gap-1 border-t border-border py-2.5 first:border-t-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Link to={roadmapHref(release.id)} className={`${linkClassName} text-sm`}>
                        {release.versionLabel}
                      </Link>
                      <RoadmapStatusPill status={release.status} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {[
                        target !== null ? t("roadmap.versions.target", { date: dates.day(target) }) : t("roadmap.versions.noTarget"),
                        t("roadmap.versions.tasksDone", { done: release.issueCounts.done, total: release.issueCounts.total }),
                      ].join(" · ")}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
          {more > 0 ? (
            <Link to={roadmapHref()} className={`${linkClassName} self-start text-xs`}>
              {t("roadmap.versions.upcomingMore", { count: more })}
            </Link>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
