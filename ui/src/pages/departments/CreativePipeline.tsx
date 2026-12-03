import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import type { DesignScreensResponse } from "@paperclipai/shared";
import { Clapperboard, Inbox, Plus } from "lucide-react";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { creativeApi, creativeKeys } from "../../api/creative";
import { departmentsApi } from "../../api/departments";
import { designScreenKeys, designScreensApi } from "../../api/designScreens";
import { projectsApi } from "../../api/projects";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { cn } from "../../lib/utils";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import { CreativeCard } from "../../components/departments/creative/CreativeCard";
import { NewCreativeDialog } from "../../components/departments/creative/NewCreativeDialog";
// Fork (UI tour A3): the pipeline works without rooms, with a one-line band; UX list A5: it is also a tab of the Kreatif room.
import { RoomlessBand } from "../../components/departments/setup/RoomlessBand";
import {
  CLOSED_VISIBLE_DAYS,
  PIPELINE_FLOW_STAGES,
  designProductChips,
  VIEW_ROOM_KEYS,
  filterItems,
  groupByStage,
  matchesKind,
  matchesView,
  pendingDecisionIdsForViewer,
  splitOldClosed,
  stageLabelKey,
  type KindFilter,
  type PipelineView,
} from "../../components/departments/creative/creative-model";

const KIND_FILTERS: readonly KindFilter[] = ["all", "creative", "design"];

function toggleClass(active: boolean) {
  return cn(
    "inline-flex min-h-9 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors",
    active ? "border-foreground bg-foreground text-background" : "border-border bg-background text-foreground hover:bg-accent",
  );
}

/**
 * Kreatif hattı: every creative piece and design proposal, by production stage.
 * `embedded`: shown as the Kreatif room's tab (UX list A5) — no breadcrumbs of
 * its own, no page padding and a section heading; `/creative` keeps the page.
 */
export function CreativePipeline({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useForkTranslation();
  const { selectedCompanyId } = useCompany();
  const { setBreadcrumbs } = useBreadcrumbs();
  const [view, setView] = useState<PipelineView>("all");
  const [kind, setKind] = useState<KindFilter>("all");
  const [formOpen, setFormOpen] = useState(false);
  /** Closed pieces older than CLOSED_VISIBLE_DAYS are left off the board until asked for. */
  const [showOldClosed, setShowOldClosed] = useState(false);

  useEffect(() => {
    // Inside the room page the room sets the breadcrumbs.
    if (embedded) return;
    setBreadcrumbs([{ label: t("creative.title") }]);
  }, [embedded, setBreadcrumbs, t]);

  const companyId = selectedCompanyId ?? "";
  const departmentsQuery = useQuery({
    queryKey: queryKeys.departments.list(companyId),
    queryFn: () => departmentsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
  });
  const enabled = departmentsQuery.data?.enabled ?? false;
  /** The server leaves out pieces closed long ago (and counts them) until they are asked for. */
  const closedWithinDays = showOldClosed ? undefined : CLOSED_VISIBLE_DAYS;
  const itemsQuery = useQuery({
    queryKey: creativeKeys.list(companyId, closedWithinDays),
    queryFn: () => creativeApi.list(companyId, closedWithinDays ? { closedWithinDays } : undefined),
    enabled: Boolean(selectedCompanyId),
    // Switching between "recent" and "all" keeps the board on screen while the other list loads.
    placeholderData: keepPreviousData,
  });
  const mineQuery = useQuery({
    queryKey: queryKeys.departments.decisionCenter(companyId, "mine"),
    queryFn: () => departmentsApi.decisionCenter(companyId, "mine"),
    enabled: Boolean(selectedCompanyId),
  });
  const roadmapQuery = useQuery({
    queryKey: creativeKeys.roadmapOptions(companyId),
    queryFn: () => creativeApi.roadmap(companyId),
    enabled: Boolean(selectedCompanyId),
  });

  /** Fork (owner, 2026-12-03): every product's design catalog, so each app's designs are one click away here. */
  const projectsQuery = useQuery({
    queryKey: queryKeys.projects.list(companyId),
    queryFn: () => projectsApi.list(companyId),
    enabled: Boolean(selectedCompanyId),
    staleTime: 60_000,
  });
  const catalogQueries = useQueries({
    queries: (projectsQuery.data ?? []).map((project) => ({
      queryKey: designScreenKeys.list(project.id),
      queryFn: () => designScreensApi.list(project.id),
      staleTime: 60_000,
    })),
  });

  const departments = useMemo(() => departmentsQuery.data?.departments ?? [], [departmentsQuery.data]);
  const items = useMemo(() => itemsQuery.data?.items ?? [], [itemsQuery.data]);
  const roadmapItems = useMemo(() => roadmapQuery.data?.items ?? [], [roadmapQuery.data]);
  /** The viewer's waiting decision cards: "Kararımı bekleyenler" matches them with each piece's newest version. */
  const mineDecisionIds = useMemo(() => pendingDecisionIdsForViewer(mineQuery.data?.items ?? []), [mineQuery.data]);
  const roadmapLabels = useMemo(
    () => new Map(roadmapItems.map((item) => [item.id, item.label])),
    [roadmapItems],
  );
  /** Fork (design revisions): the products of the design pieces; each chip opens the product's screens. */
  const designProducts = useMemo(() => {
    const products = new Map<string, string>();
    for (const item of items) if (item.kind === "design" && item.project) products.set(item.project.id, item.project.name);
    return [...products].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);

  const productChips = designProductChips(
    designProducts,
    catalogQueries
      .map((query) => query.data)
      .filter((data): data is DesignScreensResponse => Boolean(data))
      .map((data) => ({ project: data.project, screenCount: data.screens.length, hasDesigner: Boolean(data.roles.designer) })),
  );

  const views = useMemo<PipelineView[]>(() => {
    const roomViews = (["marketing", "technology"] as const).filter((key) =>
      departments.some((room) => room.key === VIEW_ROOM_KEYS[key]),
    );
    return ["all", ...roomViews, "mine"];
  }, [departments]);
  const activeView: PipelineView = views.includes(view) ? view : "all";

  // The server already left out what it counts in hiddenClosedCount; the split also covers the full list.
  const { recent, old: oldClosed } = useMemo(() => splitOldClosed(items), [items]);
  const boardItems = showOldClosed ? items : recent;
  const oldClosedCount = oldClosed.length + (showOldClosed ? 0 : itemsQuery.data?.hiddenClosedCount ?? 0);
  const kindItems = useMemo(() => boardItems.filter((item) => matchesKind(item, kind)), [boardItems, kind]);
  const shown = useMemo(
    () => filterItems(boardItems, { view: activeView, kind, mineDecisionIds }),
    [activeView, boardItems, kind, mineDecisionIds],
  );
  const columns = useMemo(() => groupByStage(shown), [shown]);

  const creativeRoom = useMemo(() => {
    const roomId = departmentsQuery.data?.categoryRoutes.creative;
    return departments.find((room) => room.id === roomId) ?? null;
  }, [departments, departmentsQuery.data]);
  const deciderNames =
    creativeRoom?.members
      .filter((member) => member.role === "decider")
      .map((member) => member.name ?? "—")
      .join(", ") || t("decisionCenter.noDeciders");

  if (!selectedCompanyId || departmentsQuery.isLoading) {
    return <PageSkeleton />;
  }

  if (departmentsQuery.isError) {
    return <EmptyState icon={Inbox} title={t("creative.loadError")} message="" />;
  }

  const flowSteps: Array<{ key: string; label: string; meta: string }> = [
    ...PIPELINE_FLOW_STAGES.map((stage) => ({
      key: stage,
      label: t(stageLabelKey(stage, "creative")),
      meta: t(`creative.flow.${stage}`, { names: deciderNames }),
    })),
    { key: "decide", label: t("creative.flow.decideLabel"), meta: t("creative.flow.decide") },
  ];

  return (
    <div className={embedded ? "flex flex-col gap-6" : "flex flex-col gap-6 p-6 md:p-8"}>
      {!enabled ? <RoomlessBand companyId={companyId} /> : null}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          {embedded ? (
            <h2 className="text-lg font-semibold text-foreground">{t("creative.title")}</h2>
          ) : (
            <h1 className="text-2xl font-semibold text-foreground">{t("creative.title")}</h1>
          )}
          <p className="text-sm text-muted-foreground">{t("creative.subtitle")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {embedded ? (
            <Button asChild variant="outline" className="min-h-11 md:min-h-9">
              <Link to="/creative">{t("nav2.creative.openFull")}</Link>
            </Button>
          ) : null}
          <Button type="button" className="min-h-11" onClick={() => setFormOpen(true)}>
            <Plus aria-hidden="true" />
            {t("creative.newItem")}
          </Button>
        </div>
      </header>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("creative.views.label")}>
          {views.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === activeView}
              onClick={() => setView(key)}
              className={toggleClass(key === activeView)}
            >
              {t(`creative.views.${key}`)}
              <span className="font-semibold">
                {kindItems.filter((item) => matchesView(item, key, mineDecisionIds)).length}
              </span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("creative.kindFilter.label")}>
          <span className="text-xs text-muted-foreground">{t("creative.kindFilter.label")}</span>
          {KIND_FILTERS.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={key === kind}
              onClick={() => setKind(key)}
              className={toggleClass(key === kind)}
            >
              {t(`creative.kindFilter.${key}`)}
            </button>
          ))}
        </div>
      </div>

      {productChips.length > 0 && kind !== "creative" ? (
        <nav className="flex flex-wrap items-center gap-2" aria-label={t("designs.title")}>
          <span className="text-xs text-muted-foreground">{t("designs.title")}</span>
          {productChips.map((product) => (
            <Link
              key={product.id}
              to={`/designs/${product.id}`}
              className="inline-flex min-h-11 items-center rounded-full border border-border bg-background px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent md:min-h-9"
            >
              {product.screenCount ? t("designs.productChip", { product: product.name, count: product.screenCount }) : product.name}
            </Link>
          ))}
        </nav>
      ) : null}

      {activeView === "mine" && mineQuery.isError ? (
        <p role="alert" className="rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
          {t("creative.board.mineError")}
        </p>
      ) : null}

      <section className="flex flex-col gap-3" aria-labelledby="creative-board-title">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="creative-board-title" className="text-base font-semibold text-foreground">
            {t("creative.board.title")}
          </h2>
          {itemsQuery.isSuccess ? (
            <span className="text-sm text-muted-foreground">{t("creative.board.count", { count: shown.length })}</span>
          ) : null}
        </div>

        {itemsQuery.isLoading ? <PageSkeleton /> : null}
        {itemsQuery.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl bg-destructive/10 p-4 text-sm text-destructive">
            <span>{t("creative.loadError")}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void itemsQuery.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        ) : null}
        {itemsQuery.isSuccess && items.length === 0 && oldClosedCount === 0 ? (
          <EmptyState
            icon={Clapperboard}
            title={t("creative.board.emptyTitle")}
            message={t("creative.board.emptyText")}
            action={t("creative.newItem")}
            onAction={() => setFormOpen(true)}
          />
        ) : null}
        {itemsQuery.isSuccess && (items.length > 0 || oldClosedCount > 0) ? (
          <div className="overflow-x-auto pb-2">
            {/* Columns share the width; the seven flow stages fit side by side on a laptop and scroll only on narrow screens. */}
            <div className="flex items-start gap-2">
              {columns.map((column) => {
                const titleId = `creative-column-${column.stage}`;
                return (
                  <section
                    key={column.stage}
                    aria-labelledby={titleId}
                    className="flex min-w-36 flex-1 flex-col gap-2 rounded-xl bg-muted/60 p-2"
                  >
                    <div className="flex items-center justify-between gap-2 px-1 py-0.5 text-sm font-semibold text-foreground">
                      <h3 id={titleId} className="min-w-0 break-words">
                        {t(stageLabelKey(column.stage, kind))}
                      </h3>
                      <span className="font-medium text-muted-foreground">{column.items.length}</span>
                    </div>
                    {column.items.length === 0 ? (
                      <p className="px-1 py-3 text-xs text-muted-foreground">{t("creative.board.columnEmpty")}</p>
                    ) : (
                      column.items.map((item) => (
                        <CreativeCard
                          key={item.id}
                          item={item}
                          boardKind={kind}
                          sourceLabel={item.source ? roadmapLabels.get(item.source.id) ?? null : null}
                        />
                      ))
                    )}
                  </section>
                );
              })}
            </div>
          </div>
        ) : null}
        {itemsQuery.isSuccess && oldClosedCount > 0 ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            <span>
              {showOldClosed
                ? t("creative.board.oldShown", { count: oldClosedCount, days: CLOSED_VISIBLE_DAYS })
                : t("creative.board.oldHidden", { count: oldClosedCount, days: CLOSED_VISIBLE_DAYS })}
            </span>
            <Button
              type="button"
              variant="link"
              className="h-auto min-h-9 px-0"
              onClick={() => setShowOldClosed((value) => !value)}
            >
              {showOldClosed ? t("creative.board.hideOld") : t("creative.board.showOld")}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5" aria-labelledby="creative-flow-title">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="creative-flow-title" className="text-base font-semibold text-foreground">
            {t("creative.flow.title")}
          </h2>
          <span className="text-sm text-muted-foreground">{t("creative.flow.subtitle")}</span>
        </div>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {flowSteps.map((step, index) => (
            <li key={step.key} className="flex gap-3">
              <span
                aria-hidden="true"
                className="flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-border text-xs font-semibold text-foreground"
              >
                {index + 1}
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">{step.label}</span>
                <span className="text-xs leading-snug text-muted-foreground">{step.meta}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <NewCreativeDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        companyId={companyId}
        departments={departments}
        categoryRoutes={departmentsQuery.data?.categoryRoutes ?? {}}
        roadmapItems={roadmapItems}
        roadmapFailed={roadmapQuery.isError}
      />
    </div>
  );
}
