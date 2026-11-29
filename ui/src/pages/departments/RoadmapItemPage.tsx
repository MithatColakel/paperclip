import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { History, Inbox, SearchX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Link, useNavigate, useParams, useSearchParams } from "@/lib/router";
import { ApiError } from "../../api/client";
import { departmentsApi } from "../../api/departments";
import { roadmapApi, roadmapKeys } from "../../api/roadmap";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { projectUrl } from "../../lib/utils";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { RoomChip } from "../../components/departments/RoomChip";
import { PlanChecklist } from "../../components/departments/roadmap/PlanChecklist";
import { PlanCreatives } from "../../components/departments/roadmap/PlanCreatives";
import { PlanDecisions } from "../../components/departments/roadmap/PlanDecisions";
import { usePlanDecisions } from "../../components/departments/roadmap/use-plan-decisions";
import { PlanNotes } from "../../components/departments/roadmap/PlanNotes";
import { PlanReleaseNotes } from "../../components/departments/roadmap/PlanReleaseNotes";
import { PlanSideRail } from "../../components/departments/roadmap/PlanSideRail";
import { PlanStatusStepper } from "../../components/departments/roadmap/PlanStatusStepper";
import { PlanTasks } from "../../components/departments/roadmap/PlanTasks";
import { isPlanId, roadmapPath, useRoadmapHref, useVersionHistoryHref } from "../../components/departments/roadmap/roadmap-links";
import { dayNumber } from "../../components/departments/roadmap/roadmap-model";
import { checklistProgress, planPlatform } from "../../components/departments/roadmap/roadmap-status";
import { useRoadmapDates } from "../../components/departments/roadmap/roadmap-format";
import { KindBadge, RoadmapStatusPill } from "../../components/departments/roadmap/RoadmapStatusPill";
// Fork (UI tour A3): a release opens without rooms too, with a one-line band.
import { RoomlessBand } from "../../components/departments/setup/RoomlessBand";
// Fork (finance): a campaign's "Para" tab (`?tab=money`, doc/business-finance.md §11.1 FinansKampanya).
import { CampaignMoneyTab } from "../../components/departments/finance/CampaignMoneyTab";
import { campaignMoneyTabVisible } from "../../components/departments/finance/money-tabs-model";
import { useBusinessFinanceAccess } from "../../hooks/useBusinessFinanceAccess";

const TABS = ["tasks", "checklist", "money", "decisions", "release-notes", "notes"] as const;
type PlanTab = (typeof TABS)[number];

function isTab(value: string | null): value is PlanTab {
  return value !== null && (TABS as readonly string[]).includes(value);
}

function TabCount({ value }: { value: string | number }) {
  return <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground">{value}</span>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "");
}

/** A release or campaign: stages, tasks, checklist, decisions and notes. */
export function RoadmapItemPage() {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  const roadmapHref = useRoadmapHref();
  const versionHistoryHref = useVersionHistoryHref();
  const navigate = useNavigate();
  const { itemId = "", companyPrefix: routePrefix = "" } = useParams<{ itemId: string; companyPrefix?: string }>();
  const { companies, selectedCompanyId, setSelectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const tabScrollRef = useRef<HTMLDivElement>(null);
  // Plan ids are UUIDs; anything else cannot be a plan, so it is "not found" without asking the server.
  const validId = isPlanId(itemId);

  const companyId = selectedCompanyId ?? "";
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  const itemQuery = useQuery({
    queryKey: roadmapKeys.item(itemId),
    queryFn: () => roadmapApi.get(itemId),
    enabled: validId,
    // A 4xx answer (not found, no access) will not change on a second try.
    retry: (failureCount, error) =>
      !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 2,
  });
  const item = itemQuery.data;
  const decisions = usePlanDecisions(item, item?.companyId ?? companyId);
  // Fork (finance): Finans access decides a campaign's money tab; read only for campaigns.
  const financeAccess = useBusinessFinanceAccess(selectedCompanyId, { enabled: item?.kind === "campaign" });
  // A plan opened under another company's address (an old link, a hand-typed
  // URL) moves to its own company: first its address, then the selection.
  const itemCompany = item ? companies.find((company) => company.id === item.companyId) ?? null : null;
  const foreignCompany = Boolean(item && selectedCompanyId && item.companyId !== selectedCompanyId);

  useEffect(() => {
    setBreadcrumbs([{ label: t("roadmap.title"), href: roadmapHref() }, ...(item ? [{ label: item.title }] : [])]);
  }, [setBreadcrumbs, t, item, roadmapHref]);

  useEffect(() => {
    if (!item || !itemCompany || !selectedCompanyId || item.companyId === selectedCompanyId) return;
    if (routePrefix.toUpperCase() !== itemCompany.issuePrefix.toUpperCase()) {
      // Step 1: move to the plan's own company address. The selection is left
      // alone until that address is on screen: changing both at once makes the
      // layout (which follows the address) and this page pull the selection
      // back and forth while the navigation is still pending.
      const search = searchParams.toString();
      navigate(`${roadmapPath(itemCompany.issuePrefix, item.id)}${search ? `?${search}` : ""}`, { replace: true });
      return;
    }
    // Step 2: the address names the plan's company; select it too.
    setSelectedCompanyId(item.companyId, { source: "route_sync" });
  }, [item, itemCompany, routePrefix, selectedCompanyId, setSelectedCompanyId, navigate, searchParams]);

  useEffect(() => {
    // The tab row scrolls sideways on narrow screens; keep the open tab in sight (only sideways).
    const row = tabScrollRef.current;
    const active = row?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    if (!row || !active) return;
    const left = active.offsetLeft;
    const right = left + active.offsetWidth;
    if (left < row.scrollLeft || right > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = Math.max(0, left - (row.clientWidth - active.offsetWidth) / 2);
    }
  }, [requestedTab, item?.id]);

  if (!selectedCompanyId || departmentsQuery.isLoading || (validId && itemQuery.isLoading)) {
    return <PageSkeleton variant="detail" />;
  }

  if (departmentsQuery.isError) {
    return (
      <EmptyState
        icon={Inbox}
        title={t("roadmap.item.loadError")}
        message={errorMessage(departmentsQuery.error)}
        action={t("common.retry")}
        onAction={() => void departmentsQuery.refetch()}
        hideActionIcon
      />
    );
  }

  if (foreignCompany && itemCompany) {
    // Switching to the plan's own company; show nothing of it under the wrong one.
    return <PageSkeleton variant="detail" />;
  }

  if (!validId || itemQuery.isError || !item || foreignCompany) {
    const notFound =
      !validId || foreignCompany || (itemQuery.error instanceof ApiError && itemQuery.error.status === 404);
    return (
      <div className="flex flex-col items-center gap-4 p-6 md:p-8">
        <EmptyState
          icon={notFound ? SearchX : Inbox}
          title={notFound ? t("roadmap.item.notFoundTitle") : t("roadmap.item.loadError")}
          message={notFound ? t("roadmap.item.notFoundText") : errorMessage(itemQuery.error)}
        />
        <div className="flex flex-wrap items-center justify-center gap-2">
          {!notFound ? (
            <Button type="button" variant="outline" onClick={() => void itemQuery.refetch()}>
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

  const start = dayNumber(item.startDate);
  const target = dayNumber(item.targetDate);
  const platform = planPlatform(item);
  const facts = [
    start !== null ? t("roadmap.item.start", { date: dates.day(start) }) : null,
    target !== null ? t("roadmap.item.target", { date: dates.day(target) }) : null,
    start === null && target === null ? t("roadmap.item.noDates") : null,
    platform ? t("roadmap.item.template", { platform: t(`roadmap.platforms.${platform}`) }) : null,
  ].filter((fact): fact is string => Boolean(fact));
  const progress = checklistProgress(item.checklist);
  // A release's name as its tasks and every other screen use it ("Securezone iOS 5.0.9"), shown when the
  // title says it otherwise; a campaign shows its label.
  const shownLabel = item.kind === "release" ? item.displayLabel ?? item.label : item.label;
  // Release notes belong to releases; a campaign link to that tab opens the tasks.
  // Fork (finance): so does a link to the money tab that this viewer, item or phase does not get.
  const moneyTab = campaignMoneyTabVisible(financeAccess.access, item);
  const tab: PlanTab =
    isTab(requestedTab)
    && !(requestedTab === "release-notes" && item.kind !== "release")
    && !(requestedTab === "money" && !moneyTab)
      ? requestedTab
      : "tasks";
  const setTab = (next: string) => {
    const params = new URLSearchParams(searchParams);
    if (next === "tasks") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: true });
  };

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      {!enabled ? <RoomlessBand companyId={item.companyId} /> : null}
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <KindBadge kind={item.kind} />
          <RoadmapStatusPill status={item.status} />
          {item.department ? <RoomChip name={item.department.name} color={item.department.color} /> : null}
        </div>
        <h1 className="text-2xl font-semibold text-foreground">{item.title}</h1>
        {shownLabel && !item.title.includes(shownLabel) ? (
          <p className="text-sm font-medium text-foreground">{shownLabel}</p>
        ) : null}
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          {item.project ? (
            <Link
              to={projectUrl({ id: item.project.id, name: item.project.name })}
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              {item.project.name}
            </Link>
          ) : (
            <span>{t("roadmap.item.noProject")}</span>
          )}
          {item.kind === "release" && item.project ? (
            <span className="inline-flex items-center gap-2">
              <span aria-hidden="true">·</span>
              <Link
                to={versionHistoryHref(item.project.id)}
                className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline"
              >
                <History aria-hidden="true" className="size-3.5" />
                {t("roadmap.versionHistoryLink")}
              </Link>
            </span>
          ) : null}
          {facts.map((fact) => (
            <span key={fact} className="inline-flex items-center gap-2">
              <span aria-hidden="true">·</span>
              {fact}
            </span>
          ))}
        </p>
      </header>

      <PlanStatusStepper item={item} />

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-4">
            {/*
              Scrolls sideways on phones, never up and down: the list grows to fit
              its triggers (44px tall on touch screens) and the bottom padding holds
              the active tab's underline, which sits just below the list.
            */}
            <div ref={tabScrollRef} className="overflow-x-auto overflow-y-hidden border-b border-border pb-0.5">
              <TabsList variant="line" className="group-data-[orientation=horizontal]/tabs:h-auto">
                <TabsTrigger value="tasks" className="px-3">
                  {t("roadmap.item.tabs.tasks")}
                  <TabCount value={item.issues.length} />
                </TabsTrigger>
                <TabsTrigger value="checklist" className="px-3">
                  {t("roadmap.item.tabs.checklist")}
                  <TabCount value={`${progress.done}/${progress.total}`} />
                </TabsTrigger>
                {/* Fork (finance): the campaign's money, for owners and marketing deciders while Finans is on. */}
                {moneyTab ? (
                  <TabsTrigger value="money" className="px-3">
                    {t("financeTabs.campaign.tab")}
                  </TabsTrigger>
                ) : null}
                <TabsTrigger value="decisions" className="px-3">
                  {t("roadmap.item.tabs.decisions")}
                  <TabCount value={decisions.decisions.length} />
                </TabsTrigger>
                {item.kind === "release" ? (
                  <TabsTrigger value="release-notes" className="px-3">
                    {t("roadmap.item.tabs.releaseNotes")}
                  </TabsTrigger>
                ) : null}
                <TabsTrigger value="notes" className="px-3">
                  {t("roadmap.item.tabs.notes")}
                </TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="tasks">
              <PlanTasks item={item} />
            </TabsContent>
            <TabsContent value="checklist">
              <PlanChecklist item={item} />
            </TabsContent>
            {moneyTab && financeAccess.access ? (
              <TabsContent value="money">
                {/* Fork (finance, review 2 #21): an archived campaign's budget is read only. */}
                <CampaignMoneyTab companyId={item.companyId} itemId={item.id} access={financeAccess.access} archived={Boolean(item.archivedAt)} />
              </TabsContent>
            ) : null}
            <TabsContent value="decisions">
              <PlanDecisions
                item={item}
                decisions={decisions.decisions}
                isLoading={decisions.isLoading}
                isError={decisions.isError}
                roomless={!enabled}
              />
            </TabsContent>
            {item.kind === "release" ? (
              <TabsContent value="release-notes">
                <PlanReleaseNotes item={item} />
              </TabsContent>
            ) : null}
            <TabsContent value="notes">
              <PlanNotes item={item} />
            </TabsContent>
          </Tabs>
          <PlanCreatives item={item} />
        </div>
        <PlanSideRail item={item} pendingDecisions={decisions.decisions.length} />
      </div>
    </div>
  );
}
