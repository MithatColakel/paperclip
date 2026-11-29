import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download, NotebookText, Plus, ShieldCheck } from "lucide-react";
import {
  BUSINESS_FINANCE_DEFAULT_TIME_ZONE,
  formatDayRange,
  formatMoneyCents,
  type BusinessLedgerDirection,
  type BusinessLedgerEntryView,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { ToggleSwitch } from "@/components/ui/toggle-switch";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { EntryDialog, type EntryDialogRequest } from "../../../components/departments/finance/EntryDialog";
import { ErrorNote, FinancePill } from "../../../components/departments/finance/FinanceBits";
import { FinanceChoiceChips } from "../../../components/departments/finance/FinanceChoiceChips";
import { FinanceHeader, type FinancePeriod } from "../../../components/departments/finance/FinanceHeader";
import { FinanceOffNotice } from "../../../components/departments/finance/FinanceOffNotice";
import { LedgerEntryPanel } from "../../../components/departments/finance/LedgerEntryPanel";
import { LedgerTable } from "../../../components/departments/finance/LedgerTable";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import { useFinanceFormat } from "../../../components/departments/finance/finance-format";
import { currentFinanceMonth, financeOffForOwner } from "../../../components/departments/finance/finance-model";
import {
  ENTRIES_KIND_FILTERS,
  ENTRIES_LINE_GROUPS,
  NO_ENTRIES_FILTERS,
  entriesFiltersActive,
  entriesFiltersToParams,
  entriesQuery,
  entryCategoryOptions,
  isVirtualEntryId,
  parseEntriesFilters,
  type EntriesFilters,
  type EntriesKindFilter,
} from "../../../components/departments/finance/entries-model";
import { groupLabel } from "../../../components/departments/finance/entries-text";
import { businessFinanceApi } from "../../../api/business-finance";
import { projectsApi } from "../../../api/projects";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { FinanceRoute, type FinancePageContext } from "./FinanceRoute";

const SELECT_CLASS =
  "h-9 max-w-full rounded-md border border-input bg-background px-2.5 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm";

function parseNew(value: string | null): BusinessLedgerDirection | null {
  return value === "expense" || value === "income" ? value : null;
}

/** Sources of the "Kaynak" filter in three groups: connections, typed-in sources and Paperclip's own record. */
function sourceGroups(sources: readonly BusinessSourceView[]) {
  const byName = (a: BusinessSourceView, b: BusinessSourceView) => a.name.localeCompare(b.name);
  return {
    connections: sources.filter((source) => source.mode === "server_pull" || source.mode === "device_push").sort(byName),
    manual: sources.filter((source) => source.mode === "manual").sort(byName),
    internal: sources.filter((source) => source.mode === "internal").sort(byName),
  };
}

function EntriesView({ access, companyId }: FinancePageContext) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const listId = useId();
  const ruleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => parseEntriesFilters(searchParams), [searchParams]);
  const selectedId = searchParams.get("entry");
  const newDirection = parseNew(searchParams.get("new"));
  const recurringKey = searchParams.get("recurringKey");
  // Pages are a stack of the server's opaque cursors, each with the rows before it. They belong to the filter they were
  // read with, so another filter starts again at the newest rows in the same render (never with an old cursor).
  const filterKey = JSON.stringify(filters);
  const [paging, setPaging] = useState<{ filterKey: string; pages: Array<{ cursor: string; offset: number }> }>({
    filterKey,
    pages: [],
  });
  const pages = paging.filterKey === filterKey ? paging.pages : [];
  const setPages = (change: (current: Array<{ cursor: string; offset: number }>) => Array<{ cursor: string; offset: number }>) =>
    setPaging({ filterKey, pages: change(pages) });
  const [correcting, setCorrecting] = useState<{ entry: BusinessLedgerEntryView; focus: "attachment" | null } | null>(null);
  const [scrollToPanel, setScrollToPanel] = useState(false);

  const sourcesQuery = useQuery({
    queryKey: queryKeys.businessFinance.sources(companyId, filters.month),
    queryFn: () => businessFinanceApi.sources(companyId, filters.month),
  });
  const areasQuery = useQuery({
    queryKey: queryKeys.businessFinance.areas(companyId, true),
    queryFn: () => businessFinanceApi.areas(companyId, { includeArchived: true }),
  });
  const projectsQuery = useQuery({
    queryKey: queryKeys.projects.list(companyId),
    queryFn: () => projectsApi.list(companyId),
  });
  const sources = useMemo(() => sourcesQuery.data?.sources ?? [], [sourcesQuery.data]);
  const sourcesById = useMemo(() => new Map(sources.map((source) => [source.id, source])), [sources]);
  const groups = useMemo(() => sourceGroups(sources), [sources]);
  const page = pages.length > 0 ? pages[pages.length - 1]! : null;
  const cursor = page?.cursor ?? null;
  const offset = page?.offset ?? 0;
  const query = useMemo(() => entriesQuery(filters, { cursor, sources }), [cursor, filters, sources]);
  const entriesQ = useQuery({
    queryKey: queryKeys.businessFinance.entries(companyId, query),
    queryFn: () => businessFinanceApi.entries(companyId, query),
    placeholderData: keepPreviousData,
  });
  const data = entriesQ.data;
  const entries = data?.entries ?? [];
  const selectedFromList = selectedId ? entries.find((entry) => entry.id === selectedId) ?? null : null;
  const asOfDay = sourcesQuery.data?.asOfDay ?? null;
  const timeZone = sourcesQuery.data?.financeTimeZone ?? BUSINESS_FINANCE_DEFAULT_TIME_ZONE;
  const products = useMemo(
    () => (projectsQuery.data ?? []).filter((project) => !project.archivedAt && !project.personalOwnerUserId),
    [projectsQuery.data],
  );
  const areas = useMemo(
    () => [...(areasQuery.data?.areas ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [areasQuery.data],
  );

  useEffect(() => {
    if (!scrollToPanel || !selectedId) return;
    setScrollToPanel(false);
    const node = panelRef.current;
    if (node && typeof node.scrollIntoView === "function") node.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [scrollToPanel, selectedId]);

  const setParams = useCallback(
    (change: (next: URLSearchParams) => void) => {
      const next = new URLSearchParams(searchParams);
      change(next);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );
  const setFilters = (patch: Partial<EntriesFilters>) =>
    setSearchParams(entriesFiltersToParams(searchParams, { ...filters, ...patch }), { replace: true });
  const select = (entryId: string | null, scroll = false) => {
    setParams((next) => (entryId ? next.set("entry", entryId) : next.delete("entry")));
    if (scroll) setScrollToPanel(true);
  };
  const openNew = (direction: BusinessLedgerDirection) =>
    setParams((next) => {
      next.set("new", direction);
      next.delete("recurringKey");
    });
  const closeDialog = () => {
    setCorrecting(null);
    if (newDirection) {
      setParams((next) => {
        next.delete("new");
        next.delete("recurringKey");
      });
    }
  };

  // A reminder's "Gider gir" (Kaynaklar, Genel bakış) names the recurring invoice; the dialog starts from it.
  const reminder = recurringKey
    ? sources.flatMap((source) => source.reminders ?? []).find((item) => item.recurringKey === recurringKey) ?? null
    : null;
  const reminderCategory = reminder ? entryCategoryOptions("expense").find((category) => category === reminder.category) ?? null : null;
  const dialogRequest: EntryDialogRequest | null = correcting
    ? { kind: "correct", entry: correcting.entry, focus: correcting.focus }
    : newDirection
      ? {
          kind: "create",
          direction: newDirection,
          prefill:
            newDirection === "expense" && reminder
              ? { vendor: reminder.vendor, recurring: true, ...(reminderCategory ? { category: reminderCategory } : {}) }
              : null,
        }
      : null;

  const period: FinancePeriod | null = asOfDay
    ? {
        month: data?.month ?? filters.month ?? currentFinanceMonth(asOfDay),
        asOfDay,
        onChange: (month) => setFilters({ month }),
      }
    : null;
  const active = entriesFiltersActive(filters);
  const periodText = data
    ? data.month
      ? fmt.month(data.month)
      : formatDayRange(data.from, data.to, fmt.locale)
    : null;
  const csvHref = businessFinanceApi.entriesCsvUrl(companyId, entriesQuery(filters, { sources }));
  const pageStart = offset + 1;
  const pageEnd = offset + entries.length;

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      <FinanceHeader access={access} tab="entries" period={period} />

      {financeOffForOwner(access) ? <FinanceOffNotice companyId={companyId} text={t("financeEntries.page.off")} /> : null}

      <section aria-label={t("financeEntries.filters.label")} className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <FinanceChoiceChips<EntriesKindFilter>
              label={t("financeEntries.filters.kind")}
              variant="segmented"
              value={filters.kind}
              onChange={(kind) => setFilters({ kind })}
              options={ENTRIES_KIND_FILTERS.map((kind) => ({ value: kind, label: t(`financeEntries.filters.kinds.${kind}`) }))}
            />
            <select
              aria-label={t("financeEntries.filters.line")}
              value={filters.line ?? ""}
              onChange={(event) => setFilters({ line: event.target.value || null })}
              className={SELECT_CLASS}
            >
              <option value="">{t("financeEntries.filters.lineAll")}</option>
              {areas.length > 0 ? (
                <optgroup label={t("financeEntries.filters.areasGroup")}>
                  {areas.map((area) => (
                    <option key={area.id} value={`area:${area.id}`}>
                      {area.status === "archived" ? t("financeEntries.filters.archivedArea", { name: area.name }) : area.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              <optgroup label={t("financeEntries.filters.linesGroup")}>
                {ENTRIES_LINE_GROUPS.map((group) => (
                  <option key={group} value={`line:${group}`}>
                    {groupLabel(group, t)}
                  </option>
                ))}
              </optgroup>
            </select>
            <select
              aria-label={t("financeEntries.filters.product")}
              value={filters.product ?? ""}
              onChange={(event) => setFilters({ product: event.target.value || null })}
              className={SELECT_CLASS}
            >
              <option value="">{t("financeEntries.filters.productAll")}</option>
              {products.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
              <option value="shared">{t("financeEntries.filters.shared")}</option>
            </select>
            <select
              aria-label={t("financeEntries.filters.source")}
              value={filters.source ?? ""}
              onChange={(event) => setFilters({ source: event.target.value || null })}
              className={SELECT_CLASS}
            >
              <option value="">{t("financeEntries.filters.sourceAll")}</option>
              {groups.connections.length > 0 ? (
                <optgroup label={t("financeEntries.filters.connectionsGroup")}>
                  {groups.connections.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.name}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {groups.manual.length > 0 ? (
                <optgroup label={t("financeEntries.filters.manualGroup")}>
                  {groups.manual.map((source) => (
                    <option key={source.id} value={source.id}>
                      {t(source.service === "manual_income" ? "financeEntries.filters.manualIncome" : "financeEntries.filters.manualExpenses")}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              {groups.internal.map((source) => (
                <option key={source.id} value={source.id}>
                  {t("financeEntries.filters.internal")}
                </option>
              ))}
            </select>
            <label className="inline-flex min-h-9 items-center gap-2 text-(length:--text-compact) font-medium text-foreground">
              <ToggleSwitch
                checked={filters.estimatedOnly}
                onCheckedChange={(estimatedOnly) => setFilters({ estimatedOnly })}
                aria-label={t("financeEntries.filters.estimatedOnly")}
              />
              <span aria-hidden="true">{t("financeEntries.filters.estimatedOnly")}</span>
            </label>
            {/* Fork (finance, review 1b #16): the attention item's narrower filter, shown while it is on so it can be turned off. */}
            {filters.fxEstimatedOnly ? (
              <label
                className="inline-flex min-h-9 items-center gap-2 text-(length:--text-compact) font-medium text-foreground"
                data-entries-fx-estimated=""
              >
                <ToggleSwitch
                  checked
                  onCheckedChange={(fxEstimatedOnly) => setFilters({ fxEstimatedOnly })}
                  aria-label={t("financeEntries.filters.fxEstimatedOnly")}
                />
                <span aria-hidden="true">{t("financeEntries.filters.fxEstimatedOnly")}</span>
              </label>
            ) : null}
            <label className="inline-flex min-h-9 items-center gap-2 text-(length:--text-compact) font-medium text-foreground">
              <ToggleSwitch
                checked={filters.includeVoided}
                onCheckedChange={(includeVoided) => setFilters({ includeVoided })}
                aria-label={t("financeEntries.filters.includeVoided")}
              />
              <span aria-hidden="true">{t("financeEntries.filters.includeVoided")}</span>
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <a href={csvHref} download data-entries-csv="">
                <Download aria-hidden="true" />
                {t("financeEntries.filters.export")}
              </a>
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => openNew("income")}>
              <Plus aria-hidden="true" />
              {t("financeEntries.filters.addIncome")}
            </Button>
            <Button type="button" size="sm" onClick={() => openNew("expense")}>
              <Plus aria-hidden="true" />
              {t("financeEntries.filters.addExpense")}
            </Button>
          </div>
        </div>

        {sourcesQuery.isError ? (
          <ErrorNote>{t("financeEntries.page.sourcesError", { reason: financeErrorText(sourcesQuery.error, t) })}</ErrorNote>
        ) : null}
        {areasQuery.isError ? (
          <ErrorNote>{t("financeEntries.page.areasError", { reason: financeErrorText(areasQuery.error, t) })}</ErrorNote>
        ) : null}
        {projectsQuery.isError ? (
          <ErrorNote>{t("financeEntries.page.projectsError", { reason: financeErrorText(projectsQuery.error, t) })}</ErrorNote>
        ) : null}

        {data ? (
          <div
            data-entries-summary=""
            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-foreground"
          >
            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
              <span className="font-semibold">
                {t(active ? "financeEntries.summary.filtered" : "financeEntries.summary.count", {
                  period: periodText,
                  count: data.totals.count,
                  n: fmt.count(data.totals.count),
                })}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {t("financeEntries.summary.income")}{" "}
                <span className="font-semibold tabular-nums text-(--status-task-icon-done)">
                  {formatMoneyCents(data.totals.incomeCents, { locale: fmt.locale })}
                </span>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {t("financeEntries.summary.expense")}{" "}
                <span className="font-semibold tabular-nums">{formatMoneyCents(data.totals.expenseCents, { locale: fmt.locale })}</span>
              </span>
              {data.totals.estimatedCount > 0 ? (
                <FinancePill tone="warn" data-entries-estimated="">
                  {t("financeEntries.summary.estimated", { count: data.totals.estimatedCount, n: fmt.count(data.totals.estimatedCount) })}
                </FinancePill>
              ) : null}
              {data.totals.voidedCount > 0 ? (
                <FinancePill tone="neutral" data-entries-voided="">
                  {t("financeEntries.summary.voided", { count: data.totals.voidedCount, n: fmt.count(data.totals.voidedCount) })}
                </FinancePill>
              ) : null}
            </span>
            {entries.length > 0 ? (
              <span data-entries-shown="" className="text-(length:--text-compact) text-muted-foreground">
                {pages.length === 0
                  ? t("financeEntries.summary.shownFirst", { n: fmt.count(entries.length) })
                  : t("financeEntries.summary.shownRange", { from: fmt.count(pageStart), to: fmt.count(pageEnd) })}
              </span>
            ) : null}
          </div>
        ) : null}
      </section>

      <section aria-labelledby={listId} className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id={listId} className="text-base font-semibold text-foreground">
            {t("financeEntries.table.title")}
          </h2>
          <span className="text-(length:--text-compact) text-muted-foreground">{t("financeEntries.table.hint")}</span>
        </div>
        {entriesQ.isLoading && !data ? (
          <PageSkeleton variant="list" />
        ) : !data ? (
          <div className="rounded-xl border border-border">
            <EmptyState
              icon={NotebookText}
              title={t("financeEntries.page.loadError")}
              message={financeErrorText(entriesQ.error, t)}
              action={t("financeEntries.common.retry")}
              hideActionIcon
              onAction={() => void entriesQ.refetch()}
            />
          </div>
        ) : entries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border" data-entries-empty={active ? "filtered" : "month"}>
            <EmptyState
              icon={NotebookText}
              title={t(active ? "financeEntries.table.empty.filteredTitle" : "financeEntries.table.empty.monthTitle")}
              message={t(active ? "financeEntries.table.empty.filteredText" : "financeEntries.table.empty.monthText")}
              action={t(active ? "financeEntries.filters.clear" : "financeEntries.filters.addExpense")}
              hideActionIcon={active}
              onAction={() =>
                active ? setSearchParams(entriesFiltersToParams(searchParams, { ...NO_ENTRIES_FILTERS, month: filters.month }), { replace: true }) : openNew("expense")
              }
            />
          </div>
        ) : (
          <>
            {entriesQ.isError ? <ErrorNote>{financeErrorText(entriesQ.error, t)}</ErrorNote> : null}
            <LedgerTable
              entries={entries}
              selectedId={selectedId}
              onSelect={(entry) => select(entry.id, true)}
              sourcesById={sourcesById}
              footer={
                <nav
                  aria-label={t("financeEntries.table.paging.label")}
                  className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/40 px-4 py-2.5 text-(length:--text-compact) text-foreground"
                >
                  <span>
                    {pages.length === 0
                      ? t("financeEntries.table.paging.footer", { count: data.totals.count, n: fmt.count(data.totals.count) })
                      : t("financeEntries.table.paging.page", { page: fmt.count(pages.length + 1), n: fmt.count(data.totals.count) })}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pages.length === 0 || entriesQ.isFetching}
                      onClick={() => setPages((current) => current.slice(0, -1))}
                    >
                      <ChevronLeft aria-hidden="true" />
                      {t("financeEntries.table.paging.newer")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!data.nextCursor || entriesQ.isFetching}
                      onClick={() => {
                        const next = data.nextCursor;
                        if (next) setPages((current) => [...current, { cursor: next, offset: offset + entries.length }]);
                      }}
                    >
                      {t("financeEntries.table.paging.older")}
                      <ChevronRight aria-hidden="true" />
                    </Button>
                  </span>
                </nav>
              }
            />
          </>
        )}
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeEntries.table.certaintyNote")}</p>
      </section>

      <div ref={panelRef}>
        {selectedId && (selectedFromList || !isVirtualEntryId(selectedId)) ? (
          <LedgerEntryPanel
            key={selectedId}
            companyId={companyId}
            entryId={selectedId}
            listEntry={selectedFromList}
            sourcesById={sourcesById}
            timeZone={timeZone}
            onSelectEntry={(entryId) => select(entryId, true)}
            onCorrect={(entry, focus) => setCorrecting({ entry, focus })}
          />
        ) : (
          <div className="rounded-xl border border-dashed border-border px-5 py-8 text-center" data-entries-no-selection="">
            <p className="text-sm font-semibold text-foreground">{t("financeEntries.panel.noneTitle")}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t("financeEntries.panel.noneText")}</p>
          </div>
        )}
      </div>

      <section aria-labelledby={ruleId} className="flex items-start gap-3 rounded-xl border border-border bg-muted/40 px-5 py-4">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="flex flex-col gap-1">
          <h2 id={ruleId} className="text-sm font-semibold text-foreground">
            {t("financeEntries.rule.title")}
          </h2>
          <p className="text-sm leading-relaxed text-foreground">{t("financeEntries.rule.text")}</p>
          <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeEntries.rule.resend")}</p>
        </div>
      </section>

      <EntryDialog
        open={dialogRequest !== null}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
        companyId={companyId}
        request={dialogRequest}
        asOfDay={asOfDay}
        financeTimeZone={sourcesQuery.data?.financeTimeZone ?? null}
        onSaved={(entryId) => {
          setCorrecting(null);
          setParams((next) => {
            next.delete("new");
            next.delete("recurringKey");
            next.set("entry", entryId);
          });
          setScrollToPanel(true);
        }}
      />
    </div>
  );
}

/**
 * Fork (finance): Kayıtlar, `/:prefix/finance/entries` (doc §11.1, draft FinansKayitlar). The money ledger of the
 * month with its filters, totals for the whole filter, cursor pages, the CSV export of the same filter, a row's panel
 * and the entry dialog (`?new=expense|income`, "Düzeltme kaydı ekle"). Owner only; rows are never deleted.
 */
export function FinanceEntriesPage() {
  return <FinanceRoute tab="entries">{(context) => <EntriesView {...context} />}</FinanceRoute>;
}
