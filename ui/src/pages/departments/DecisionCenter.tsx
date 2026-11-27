import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Inbox } from "lucide-react";
import type { DepartmentSummary } from "@paperclipai/shared";
import { useNavigate } from "@/lib/router";
import { departmentsApi, type DecisionCenterView } from "../../api/departments";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { cn } from "../../lib/utils";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { DecisionCenterCard } from "../../components/departments/DecisionCenterCard";
import { RoomChip } from "../../components/departments/RoomChip";

function deciderNames(department: DepartmentSummary) {
  return department.members
    .filter((member) => member.role === "decider")
    .map((member) => member.name ?? "—")
    .join(", ");
}

/** Karar merkezi: decisions routed to rooms by type, answered by the room's deciders. */
export function DecisionCenter() {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const [view, setView] = useState<DecisionCenterView>("mine");

  useEffect(() => {
    setBreadcrumbs([{ label: t("decisionCenter.title") }]);
  }, [setBreadcrumbs, t]);

  const companyId = selectedCompanyId ?? "";
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  const centerQuery = useQuery({
    queryKey: queryKeys.departments.decisionCenter(companyId, view),
    queryFn: () => departmentsApi.decisionCenter(companyId, view),
    enabled: Boolean(selectedCompanyId) && enabled,
  });

  const departments = departmentsQuery.data?.departments ?? [];
  const counts = centerQuery.data?.counts;
  const items = centerQuery.data?.items ?? [];
  const tabs = useMemo(
    () =>
      (["mine", "all"] as const).map((key) => ({
        key,
        label: t(`decisionCenter.tabs.${key}`),
        count: counts ? counts[key] : null,
      })),
    [counts, t],
  );

  if (!selectedCompanyId || departmentsQuery.isLoading) {
    return <PageSkeleton />;
  }

  if (departmentsQuery.isError) {
    return <EmptyState icon={Inbox} title={t("decisionCenter.loadError")} message="" />;
  }

  if (!enabled) {
    return (
      <EmptyState
        icon={Inbox}
        title={t("decisionCenter.notEnabledTitle")}
        message={t("decisionCenter.notEnabledText")}
        action={t("decisionCenter.openClassic")}
        hideActionIcon
        onAction={() => navigate("/decisions")}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold text-foreground">{t("decisionCenter.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("decisionCenter.subtitle")}</p>
      </header>

      <div className="flex flex-wrap gap-2" role="group" aria-label={t("decisionCenter.title")}>
        {tabs.map((tab) => {
          const active = tab.key === view;
          return (
            <button
              key={tab.key}
              type="button"
              aria-pressed={active}
              onClick={() => setView(tab.key)}
              className={cn(
                "inline-flex min-h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors",
                active
                  ? "border-foreground bg-foreground text-background"
                  : "border-border bg-background text-foreground hover:bg-accent",
              )}
            >
              {tab.label}
              {tab.count !== null ? <span className="font-semibold">{tab.count}</span> : null}
            </button>
          );
        })}
      </div>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <section className="flex min-w-0 flex-1 flex-col gap-4">
          {centerQuery.isLoading ? <PageSkeleton /> : null}
          {centerQuery.isError ? (
            <EmptyState icon={Inbox} title={t("decisionCenter.loadError")} message="" />
          ) : null}
          {!centerQuery.isLoading && !centerQuery.isError && items.length === 0 ? (
            <EmptyState
              icon={CheckCircle2}
              title={view === "mine" ? t("decisionCenter.allDoneTitle") : t("decisionCenter.emptyAllTitle")}
              message={view === "mine" ? t("decisionCenter.allDoneText") : t("decisionCenter.emptyAllText")}
            />
          ) : null}
          {items.map((item) => (
            <DecisionCenterCard key={`${item.subjectKind}:${item.subjectId}`} item={item} />
          ))}
        </section>

        <aside className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0">
          <section className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
            <h2 className="text-sm font-semibold text-foreground">{t("decisionCenter.waitingInRooms")}</h2>
            <ul className="flex flex-col">
              {departments.map((department) => (
                <li
                  key={department.id}
                  className="flex items-center justify-between gap-3 border-t border-border py-2 first:border-t-0"
                >
                  <div className="flex min-w-0 flex-col gap-1">
                    <RoomChip name={department.name} color={department.color} className="self-start" />
                    <span className="truncate text-xs text-muted-foreground">
                      {deciderNames(department) || t("decisionCenter.noDeciders")}
                    </span>
                  </div>
                  <span className="text-sm font-semibold text-foreground">
                    {counts?.byDepartment[department.key] ?? 0}
                  </span>
                </li>
              ))}
              {counts && counts.unrouted > 0 ? (
                <li className="flex items-center justify-between gap-3 border-t border-border py-2">
                  <span className="text-xs text-muted-foreground">{t("decisionCenter.unrouted")}</span>
                  <span className="text-sm font-semibold text-foreground">{counts.unrouted}</span>
                </li>
              ) : null}
            </ul>
          </section>
          <section className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4 text-sm leading-relaxed">
            <h2 className="font-semibold text-foreground">{t("decisionCenter.whyMe")}</h2>
            <p className="text-muted-foreground">{t("decisionCenter.whyMeText")}</p>
          </section>
          <section className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4 text-sm leading-relaxed">
            <h2 className="font-semibold text-foreground">{t("decisionCenter.timeRules")}</h2>
            <p className="text-muted-foreground">{t("decisionCenter.timeRulesText")}</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
