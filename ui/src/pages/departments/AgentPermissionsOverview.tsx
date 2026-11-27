import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, KeyRound } from "lucide-react";
import { AGENT_INTEGRATION_EXPIRING_DAYS } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { Link } from "@/lib/router";
import { agentIntegrationKeys, agentIntegrationsApi } from "../../api/agentIntegrations";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { formatShortDate } from "../../components/departments/permissions/format";
import {
  describeIntegrationError,
  isAccessDenied,
  permissionLanguage,
} from "../../components/departments/permissions/integration-status";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { agentDetailHref } from "../agent-detail-navigation";
import { auditSectionHref } from "../audit/audit-navigation";
import { DefinitionsSection } from "./agent-permissions/DefinitionsSection";
import { PermissionMatrix } from "./agent-permissions/PermissionMatrix";
import {
  STATUS_FILTERS,
  expiringPermissions,
  filterAgents,
  overviewStats,
  visibleSystems,
  type StatusFilter,
} from "./agent-permissions/overview";

const STAT_STYLES = {
  systems: { "--sc": "var(--status-task-backlog)" } as CSSProperties,
  connected: { "--sc": "var(--status-task-done)" } as CSSProperties,
  problem: { "--sc": "var(--status-task-todo)" } as CSSProperties,
  agents: { "--sc": "var(--status-task-in_progress)" } as CSSProperties,
};

/**
 * Settings › Ajan yetkileri: who can reach which outside system, agents ×
 * systems, and the company's own systems. Permissions themselves are given only
 * on each agent's page (owner decision 14); every row leads there.
 */
export function AgentPermissionsOverview() {
  const { t, i18n } = useForkTranslation();
  const language = permissionLanguage(i18n.language);
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const companyId = selectedCompanyId ?? "";
  const [systemKey, setSystemKey] = useState("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [showArchived, setShowArchived] = useState(false);
  const systemFilterId = useId();
  const statusFilterId = useId();
  const titleId = useId();

  useEffect(() => {
    setBreadcrumbs([
      { label: t("permissions.overview.settings"), href: "/company/settings" },
      { label: t("permissions.overview.title") },
    ]);
  }, [setBreadcrumbs, t]);

  const matrixQuery = useQuery({
    queryKey: agentIntegrationKeys.company(companyId),
    queryFn: () => agentIntegrationsApi.listForCompany(companyId),
    enabled: companyId.length > 0,
    retry: (failureCount, error) => !isAccessDenied(error) && failureCount < 2,
  });
  const definitionsQuery = useQuery({
    queryKey: [...agentIntegrationKeys.definitions(companyId), showArchived ? "with-archived" : "active"] as const,
    queryFn: () => agentIntegrationsApi.definitions(companyId, showArchived),
    enabled: companyId.length > 0,
    retry: (failureCount, error) => !isAccessDenied(error) && failureCount < 2,
  });

  const data = matrixQuery.data;
  const systems = useMemo(() => data?.integrations ?? [], [data]);
  // A filter on a system that no longer exists falls back to every system.
  const activeSystemKey = systemKey === "all" || systems.some((system) => system.key === systemKey) ? systemKey : "all";
  const columns = useMemo(() => visibleSystems(systems, activeSystemKey), [systems, activeSystemKey]);
  const rows = useMemo(
    () => (data ? filterAgents(data, { systemKey: activeSystemKey, status }) : []),
    [data, activeSystemKey, status],
  );
  const stats = data ? overviewStats(data) : null;
  const expiring = useMemo(() => (data ? expiringPermissions(data) : []), [data]);
  const canManage = data?.canManage ?? definitionsQuery.data?.canManage ?? false;

  if (!selectedCompanyId) {
    return <EmptyState icon={Building2} message={t("permissions.overview.noCompany")} />;
  }
  if (matrixQuery.isLoading) return <PageSkeleton variant="list" />;
  if (!data) {
    const error = describeIntegrationError(matrixQuery.error);
    return (
      <div role="alert" className="flex max-w-3xl flex-col gap-2 rounded-xl border border-border bg-card p-4 text-sm">
        <p className="font-medium text-foreground">{t("permissions.overview.loadError")}</p>
        <p className="text-muted-foreground">{t(`permissions.${error.key}`, error.values)}</p>
        {!isAccessDenied(matrixQuery.error) ? (
          <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => void matrixQuery.refetch()}>
            {t("common.retry")}
          </Button>
        ) : null}
      </div>
    );
  }

  const filtered = activeSystemKey !== "all" || status !== "all";

  return (
    <div className="flex w-full max-w-7xl flex-col gap-6">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <KeyRound aria-hidden="true" className="size-5 text-muted-foreground" />
          <h1 id={titleId} className="text-lg font-semibold text-foreground">
            {t("permissions.overview.title")}
          </h1>
          <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
            {t("permissions.overview.badge")}
          </span>
        </div>
        <p className="max-w-3xl text-sm text-muted-foreground">{t("permissions.overview.subtitle")}</p>
        {stats ? (
          <ul aria-label={t("permissions.overview.statsLabel")} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-foreground">
            {(
              [
                ["systems", stats.systems],
                ["agents", stats.agents],
                ["connected", stats.connected],
                ["problem", stats.problem],
              ] as const
            ).map(([key, count]) => (
              <li key={key} className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="status-fill size-2 rounded-full" style={STAT_STYLES[key]} />
                <span className={key === "problem" && count > 0 ? "font-medium" : undefined}>
                  {t(`permissions.overview.stats.${key}`, { count })}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </header>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <section aria-labelledby={titleId} className="flex flex-col gap-3">
            <div
              role="group"
              aria-label={t("permissions.overview.filters.label")}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="flex w-full flex-col gap-1.5 sm:w-56">
                <Label htmlFor={systemFilterId}>{t("permissions.overview.filters.system")}</Label>
                <NativeSelect
                  id={systemFilterId}
                  className="min-h-11 sm:min-h-9"
                  value={activeSystemKey}
                  onChange={(event) => setSystemKey(event.target.value)}
                >
                  <option value="all">{t("permissions.overview.filters.allSystems")}</option>
                  {systems.map((system) => (
                    <option key={system.key} value={system.key}>
                      {system.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex w-full flex-col gap-1.5 sm:w-56">
                <Label htmlFor={statusFilterId}>{t("permissions.overview.filters.status")}</Label>
                <NativeSelect
                  id={statusFilterId}
                  className="min-h-11 sm:min-h-9"
                  value={status}
                  onChange={(event) => setStatus(event.target.value as StatusFilter)}
                >
                  {STATUS_FILTERS.map((filter) => (
                    <option key={filter} value={filter}>
                      {filter === "all" ? t("permissions.overview.filters.allStatuses") : t(`permissions.overview.filters.${filter}`)}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              {filtered ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 sm:min-h-9"
                  onClick={() => {
                    setSystemKey("all");
                    setStatus("all");
                  }}
                >
                  {t("permissions.overview.filters.clear")}
                </Button>
              ) : null}
            </div>

            {data.agents.length === 0 ? (
              <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
                {t("permissions.overview.matrix.empty")}
              </p>
            ) : rows.length === 0 ? (
              <p role="status" className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
                {t("permissions.overview.matrix.filteredEmpty")}
              </p>
            ) : (
              <PermissionMatrix systems={columns} agents={rows} />
            )}
            <p className="text-xs text-muted-foreground">{t("permissions.overview.matrix.legend")}</p>
          </section>

          <DefinitionsSection
            companyId={companyId}
            definitions={definitionsQuery.data?.definitions}
            isLoading={definitionsQuery.isLoading}
            error={definitionsQuery.error}
            onRetry={() => void definitionsQuery.refetch()}
            canManage={canManage}
            systems={systems}
            showArchived={showArchived}
            onShowArchivedChange={setShowArchived}
          />
        </div>

        <aside className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            <h2 className="text-sm font-semibold text-foreground">{t("permissions.overview.expiring.title")}</h2>
            {expiring.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("permissions.overview.expiring.empty", { days: AGENT_INTEGRATION_EXPIRING_DAYS })}
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {expiring.map((item) => (
                  <li key={`${item.agentId}:${item.systemKey}`} className="flex flex-col gap-0.5 text-sm">
                    <span className="font-medium text-foreground">
                      {t("permissions.overview.expiring.item", { system: item.systemName, agent: item.agentName })}
                    </span>
                    <span className={item.daysLeft === 0 ? "text-destructive" : "text-muted-foreground"}>
                      {formatShortDate(item.expiresAt, language)} ·{" "}
                      {item.daysLeft === 0
                        ? t("permissions.overview.expiring.expired")
                        : t("permissions.overview.expiring.in", { count: item.daysLeft })}
                    </span>
                    <Link
                      to={agentDetailHref(item.agentId, "permissions")}
                      className="self-start text-xs font-medium text-foreground underline-offset-4 hover:underline"
                      aria-label={t("permissions.overview.matrix.openLabel", { name: item.agentName })}
                    >
                      {t("permissions.overview.matrix.open")}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
            <h2 className="text-sm font-semibold text-foreground">{t("permissions.overview.howTo.title")}</h2>
            <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm leading-relaxed text-foreground">
              <li>{t("permissions.overview.howTo.step1")}</li>
              <li>{t("permissions.overview.howTo.step2")}</li>
              <li>{t("permissions.overview.howTo.step3")}</li>
            </ol>
            <p className="text-xs text-muted-foreground">{t("permissions.overview.howTo.note")}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              <Link to="/agents" className="text-xs font-medium text-foreground underline-offset-4 hover:underline">
                {t("permissions.overview.howTo.goAgents")}
              </Link>
              <Link
                to={`${auditSectionHref("activity")}?action=agent.`}
                className="text-xs font-medium text-foreground underline-offset-4 hover:underline"
              >
                {t("permissions.overview.howTo.activity")}
              </Link>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
