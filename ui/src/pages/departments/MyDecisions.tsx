import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Inbox } from "lucide-react";
import type { MyDecisionCompanyCount, MyDecisionItem } from "@paperclipai/shared";
import { Link, useSearchParams } from "@/lib/router";
import { departmentsApi } from "../../api/departments";
import { useBreadcrumbs } from "../../context/BreadcrumbContext";
import { useCompany } from "../../context/CompanyContext";
import { useMyDecisionCounts } from "../../hooks/useMyDecisionCounts";
import { useForkTranslation } from "../../i18n";
import { queryKeys } from "../../lib/queryKeys";
import { cn } from "../../lib/utils";
import { CompanyPatternIcon } from "../../components/CompanyPatternIcon";
import { EmptyState } from "../../components/EmptyState";
import { PageSkeleton } from "../../components/PageSkeleton";
import type { DecisionCardEnding } from "../../components/departments/DecisionCenterCard";
import { MyDecisionRow, type MyDecisionRowCompany } from "../../components/departments/decisions/MyDecisionRow";
import { decisionKey } from "../../components/departments/decisions/decision-list-model";
import {
  companyDecisionCenterPath,
  groupByCompany,
  itemsOfCompany,
  parseMyDecisionsQuery,
  sortByUrgency,
  summarize,
  waitedFor,
  writeMyDecisionsQuery,
  type MyDecisionsQuery,
} from "../../components/departments/decisions/my-decisions-model";

/** The clock waits and deadlines are judged by; it moves once a minute. */
function useMinuteClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

const SECTION = "flex flex-col gap-2 rounded-xl border border-border bg-card p-4";
const SEGMENTED = "flex flex-wrap gap-0.5 rounded-lg bg-muted p-0.5";
const SEGMENT =
  "inline-flex min-h-11 items-center gap-2 rounded-md px-3.5 text-sm font-medium text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9";
const FILTER_LABEL = "w-28 shrink-0 text-sm text-muted-foreground";

function CountPill({ count, muted = false }: { count: number; muted?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-semibold",
        muted ? "bg-muted text-foreground" : "bg-foreground text-background",
      )}
    >
      {count}
    </span>
  );
}

/**
 * Fork (Kararlarım): every decision waiting for the signed-in person in every
 * company they belong to, on one page, whichever company is selected. Plain
 * yes / no decisions are answered here (the answer is recorded in the
 * decision's company); the rest open in their company's Karar merkezi. Owners
 * can read another person's list in the companies they own (`?for=`),
 * read-only. Company by company (most pressing company first) or one list by
 * urgency (`?view=urgency`); `?company=` keeps one company.
 */
export function MyDecisions() {
  const { t } = useForkTranslation();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { companies } = useCompany();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = useMemo(() => parseMyDecisionsQuery(searchParams), [searchParams]);
  const now = useMinuteClock();
  const counts = useMyDecisionCounts();
  const [openKey, setOpenKey] = useState<string | null>(null);
  /** Decisions answered here, kept in their place (with how they ended) until the page is left. */
  const [answered, setAnswered] = useState<Map<string, { item: MyDecisionItem; ending: DecisionCardEnding }>>(() => new Map());

  useEffect(() => {
    setBreadcrumbs([{ label: t("myDecisions.title") }]);
  }, [setBreadcrumbs, t]);

  const listQuery = useQuery({
    queryKey: queryKeys.departments.myDecisions(query.person),
    queryFn: () => departmentsApi.myDecisions(query.person),
    refetchInterval: 60_000,
  });
  const data = listQuery.data;
  const self = data ? data.person.self : !query.person;

  const update = useCallback(
    (patch: Partial<MyDecisionsQuery>) => {
      setOpenKey(null);
      setSearchParams(writeMyDecisionsQuery(searchParams, patch), { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const companyById = useMemo(() => new Map(companies.map((company) => [company.id, company])), [companies]);
  const rowCompany = useCallback(
    (companyId: string): MyDecisionRowCompany | null => {
      const company = companyById.get(companyId);
      return company ? { id: company.id, name: company.name, issuePrefix: company.issuePrefix, logoUrl: company.logoUrl } : null;
    },
    [companyById],
  );
  const companyName = useCallback((companyId: string) => companyById.get(companyId)?.name ?? "—", [companyById]);

  // Waiting decisions (from the server), and the ones answered here that the list no longer returns.
  const pending = useMemo(
    () => (data?.items ?? []).filter((item) => !answered.has(decisionKey(item)) && companyById.has(item.companyId)),
    [answered, companyById, data],
  );
  const listed = useMemo(() => {
    const serverItems = (data?.items ?? []).filter((item) => companyById.has(item.companyId));
    if (!self) return serverItems;
    const onServer = new Set(serverItems.map((item) => decisionKey(item)));
    const gone = [...answered.values()].filter((entry) => !onServer.has(decisionKey(entry.item))).map((entry) => entry.item);
    return [...serverItems, ...gone];
  }, [answered, companyById, data, self]);
  const shown = useMemo(() => itemsOfCompany(listed, query.company), [listed, query.company]);
  const summary = useMemo(() => summarize(pending, now), [pending, now]);
  const groups = useMemo(() => groupByCompany(shown, now), [shown, now]);
  const urgencyList = useMemo(() => sortByUrgency(shown, now), [shown, now]);
  const pendingIn = useCallback(
    (companyId: string) => pending.filter((item) => item.companyId === companyId),
    [pending],
  );

  const onAnswered = useCallback((item: MyDecisionItem, ending: DecisionCardEnding) => {
    setAnswered((current) => new Map(current).set(decisionKey(item), { item, ending }));
    setOpenKey(null);
  }, []);

  const ageText = (createdAt: string | null) => {
    if (!createdAt) return "—";
    const waited = waitedFor(createdAt, now);
    return t(`myDecisions.age.${waited.unit}`, { count: waited.count });
  };

  if (listQuery.isLoading && !data) return <PageSkeleton />;

  if (listQuery.isError && !data) {
    // Someone else's list that cannot be read (no longer a member, or not an owner) leads back to one's own.
    return (
      <div className="p-6 md:p-8">
        <EmptyState
          icon={Inbox}
          title={t("myDecisions.loadError")}
          message=""
          action={query.person ? t("myDecisions.backToMine") : t("common.retry")}
          hideActionIcon
          onAction={() => (query.person ? update({ person: null, company: null }) : void listQuery.refetch())}
        />
      </div>
    );
  }

  const personName = data?.person.name ?? t("myDecisions.other.someone");
  const people = data?.people ?? [];
  const showPeople = people.length > 0 || !self;
  const selfCount = self ? pending.length : counts.active ? counts.total : null;
  const companyRows: MyDecisionCompanyCount[] = (data?.companies ?? []).filter((entry) => companyById.has(entry.companyId));
  const companyOrder = new Map(groupByCompany(pending, now).map((group, index) => [group.companyId, index]));
  const orderedCompanyRows = [...companyRows].sort(
    (a, b) =>
      (companyOrder.get(a.companyId) ?? Number.POSITIVE_INFINITY) - (companyOrder.get(b.companyId) ?? Number.POSITIVE_INFINITY)
      || companyName(a.companyId).localeCompare(companyName(b.companyId)),
  );
  const companyChips = orderedCompanyRows.filter((entry) => pendingIn(entry.companyId).length > 0);
  const nothingAtAll = listed.length === 0;
  const nothingHere = !nothingAtAll && shown.length === 0;

  const tiles = [
    {
      key: "waiting",
      label: t("myDecisions.tiles.waiting"),
      value: String(summary.waiting),
      note:
        summary.companiesWithWork > 0
          ? t("myDecisions.tiles.waitingNote", { count: summary.companiesWithWork })
          : t("myDecisions.tiles.waitingNone"),
      warn: false,
    },
    {
      key: "due",
      label: t("myDecisions.tiles.due"),
      value: String(summary.dueOrOverdue),
      note:
        summary.overdue > 0
          ? t("myDecisions.tiles.dueOverdue", { count: summary.overdue })
          : summary.dueOrOverdue > 0
            ? t("myDecisions.tiles.dueToday")
            : t("myDecisions.tiles.dueNone"),
      warn: summary.dueOrOverdue > 0,
    },
    {
      key: "oldest",
      label: t("myDecisions.tiles.oldest"),
      value: summary.oldest ? ageText(summary.oldest.createdAt) : "—",
      note: summary.oldest ? companyName(summary.oldest.companyId) : t("myDecisions.tiles.oldestNone"),
      warn: false,
    },
    {
      key: "work",
      label: t("myDecisions.tiles.work"),
      value: String(summary.waitingTasks),
      note: t("myDecisions.tiles.workNote"),
      warn: false,
    },
  ];

  const renderRows = (items: MyDecisionItem[], showCompany: boolean) => (
    <ul className="flex flex-col">
      {items.map((item) => {
        const company = rowCompany(item.companyId);
        if (!company) return null;
        const key = decisionKey(item);
        return (
          <MyDecisionRow
            key={key}
            item={item}
            company={company}
            showCompany={showCompany}
            readOnly={!self}
            ending={answered.get(key)?.ending ?? null}
            onAnswered={onAnswered}
            expanded={openKey === key}
            onToggle={() => setOpenKey((current) => (current === key ? null : key))}
            now={now}
          />
        );
      })}
    </ul>
  );

  return (
    <div className="flex flex-col gap-6 p-6 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex max-w-3xl flex-col gap-1.5">
          <h1 className="text-2xl font-semibold text-foreground">{t("myDecisions.title")}</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">{t("myDecisions.subtitle")}</p>
        </div>
        <p className="text-sm text-muted-foreground">{t("myDecisions.refreshNote")}</p>
      </header>

      {listQuery.isError ? (
        // A refresh that failed keeps the last list on screen, and says so.
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 px-4 py-3 text-sm"
        >
          <span className="text-destructive">{t("myDecisions.refreshError")}</span>
          <button
            type="button"
            onClick={() => void listQuery.refetch()}
            className="min-h-11 rounded-md px-3 font-medium text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
          >
            {t("common.retry")}
          </button>
        </div>
      ) : null}

      <section aria-label={t("myDecisions.tiles.label")} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <div
            key={tile.key}
            data-my-decisions-tile={tile.key}
            className={cn(SECTION, "gap-1", tile.warn && "border-destructive/40")}
          >
            <span className={cn("text-xs font-medium text-muted-foreground", tile.warn && "text-destructive")}>{tile.label}</span>
            <span className={cn("text-2xl font-semibold text-foreground", tile.warn && "text-destructive")}>{tile.value}</span>
            <span className="text-sm text-muted-foreground">{tile.note}</span>
          </div>
        ))}
      </section>

      <section aria-label={t("myDecisions.filters.label")} className="flex flex-col gap-3">
        {showPeople ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className={FILTER_LABEL} id="my-decisions-person-label">
              {t("myDecisions.filters.person")}
            </span>
            <div role="group" aria-labelledby="my-decisions-person-label" className={SEGMENTED}>
              <button
                type="button"
                aria-pressed={self}
                onClick={() => update({ person: null, company: null })}
                className={cn(SEGMENT, self ? "bg-foreground text-background" : "hover:bg-accent")}
              >
                {t("myDecisions.filters.me")}
                {selfCount !== null ? <span className="text-xs font-semibold opacity-80">{selfCount}</span> : null}
              </button>
              {people.map((person) => {
                const active = !self && data?.person.userId === person.userId;
                return (
                  <button
                    key={person.userId}
                    type="button"
                    aria-pressed={active}
                    onClick={() => update({ person: person.userId, company: null })}
                    className={cn(SEGMENT, active ? "bg-foreground text-background" : "hover:bg-accent")}
                  >
                    {person.name ?? t("myDecisions.other.someone")}
                    <span className="text-xs font-semibold opacity-80">{person.count}</span>
                  </button>
                );
              })}
              {!self && data && !people.some((person) => person.userId === data.person.userId) ? (
                <button type="button" aria-pressed className={cn(SEGMENT, "bg-foreground text-background")}>
                  {personName}
                  <span className="text-xs font-semibold opacity-80">{pending.length}</span>
                </button>
              ) : null}
            </div>
            <span className="text-sm text-muted-foreground">{t("myDecisions.filters.personNote")}</span>
          </div>
        ) : null}

        {companyChips.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className={FILTER_LABEL} id="my-decisions-company-label">
              {t("myDecisions.filters.company")}
            </span>
            <div role="group" aria-labelledby="my-decisions-company-label" className="flex flex-wrap gap-2">
              {[{ companyId: null as string | null, label: t("myDecisions.filters.allCompanies"), count: pending.length }]
                .concat(
                  companyChips.map((entry) => ({
                    companyId: entry.companyId as string | null,
                    label: companyName(entry.companyId),
                    count: pendingIn(entry.companyId).length,
                  })),
                )
                .map((chip) => {
                  const active = query.company === chip.companyId;
                  return (
                    <button
                      key={chip.companyId ?? "all"}
                      type="button"
                      aria-pressed={active}
                      onClick={() => update({ company: chip.companyId })}
                      className={cn(
                        "inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9",
                        active
                          ? "border-foreground bg-foreground text-background"
                          : "border-border bg-background text-foreground hover:bg-accent",
                      )}
                    >
                      {chip.label}
                      <span className="font-semibold">{chip.count}</span>
                    </button>
                  );
                })}
            </div>
          </div>
        ) : null}

        {!nothingAtAll ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className={FILTER_LABEL} id="my-decisions-view-label">
              {t("myDecisions.filters.view")}
            </span>
            <div role="group" aria-labelledby="my-decisions-view-label" className={SEGMENTED}>
              {(["company", "urgency"] as const).map((view) => (
                <button
                  key={view}
                  type="button"
                  aria-pressed={query.view === view}
                  onClick={() => update({ view })}
                  className={cn(SEGMENT, query.view === view ? "bg-foreground text-background" : "hover:bg-accent")}
                >
                  {t(view === "company" ? "myDecisions.filters.byCompany" : "myDecisions.filters.byUrgency")}
                </button>
              ))}
            </div>
            <span className="text-sm text-muted-foreground">
              {t(query.view === "company" ? "myDecisions.filters.byCompanyNote" : "myDecisions.filters.byUrgencyNote")}
            </span>
          </div>
        ) : null}
      </section>

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <section className="flex min-w-0 flex-1 flex-col gap-4" aria-label={t("myDecisions.title")}>
          {!self ? (
            <div className="flex flex-col gap-0.5 rounded-xl border border-border bg-muted/40 px-4 py-3">
              <h2 className="text-base font-semibold text-foreground">
                {t("myDecisions.other.title", { name: personName, count: pending.length })}
              </h2>
              <p className="text-sm text-muted-foreground">{t("myDecisions.other.note")}</p>
            </div>
          ) : null}

          {nothingAtAll || nothingHere ? (
            <div role="status" className="rounded-xl border border-dashed border-border">
              <EmptyState
                icon={CheckCircle2}
                title={t("myDecisions.empty.allDoneTitle")}
                message={
                  !self
                    ? t("myDecisions.empty.otherDoneText", { name: personName })
                    : nothingHere
                      ? t("myDecisions.empty.companyDoneText")
                      : t("myDecisions.empty.allDoneText")
                }
              />
            </div>
          ) : query.view === "urgency" ? (
            <section
              aria-label={query.company ? companyName(query.company) : t("myDecisions.group.allCompanies")}
              className="overflow-hidden rounded-xl border border-border bg-card"
            >
              <div className="border-b border-border bg-muted/40 px-4 py-3">
                <h2 className="text-sm font-semibold text-foreground">
                  {query.company ? companyName(query.company) : t("myDecisions.group.allCompanies")}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {t("myDecisions.group.urgencyMeta", { count: urgencyList.filter((item) => !answered.has(decisionKey(item))).length })}
                </p>
              </div>
              {renderRows(urgencyList, !query.company)}
            </section>
          ) : (
            groups.map((group) => {
              const company = rowCompany(group.companyId);
              if (!company) return null;
              const open = group.items.filter((item) => !answered.has(decisionKey(item)));
              const oldestOpen = open.reduce<string | null>(
                (oldest, item) => (!oldest || Date.parse(item.createdAt) < Date.parse(oldest) ? item.createdAt : oldest),
                null,
              );
              return (
                <section
                  key={group.companyId}
                  aria-label={company.name}
                  data-my-decisions-company={group.companyId}
                  className="overflow-hidden rounded-xl border border-border bg-card"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CompanyPatternIcon
                        companyName={company.name}
                        logoUrl={company.logoUrl}
                        className="size-7 shrink-0 rounded-md text-(length:--text-micro)"
                      />
                      <div className="flex min-w-0 flex-col">
                        <h2 className="truncate text-sm font-semibold text-foreground">{company.name}</h2>
                        <p className="text-xs text-muted-foreground">
                          {open.length > 0
                            ? t("myDecisions.group.meta", { count: open.length, age: ageText(oldestOpen) })
                            : t("myDecisions.empty.companyDoneText")}
                        </p>
                      </div>
                    </div>
                    <Link
                      to={companyDecisionCenterPath(company.issuePrefix)}
                      className="text-sm font-medium text-foreground underline-offset-4 hover:underline"
                    >
                      {t("myDecisions.group.openCenter")}
                    </Link>
                  </div>
                  {renderRows(group.items, false)}
                </section>
              );
            })
          )}
        </section>

        <aside className="flex w-full flex-col gap-4 lg:w-80 lg:shrink-0" aria-label={t("myDecisions.rail.label")}>
          {orderedCompanyRows.length > 0 ? (
            <section className={SECTION} aria-labelledby="my-decisions-companies-title">
              <h2 id="my-decisions-companies-title" className="text-sm font-semibold text-foreground">
                {t("myDecisions.rail.companies")}
              </h2>
              <ul className="flex flex-col">
                {orderedCompanyRows.map((entry) => {
                  const company = rowCompany(entry.companyId);
                  if (!company) return null;
                  const open = pendingIn(entry.companyId);
                  const urgent = open.filter((item) => item.urgency === "urgent").length;
                  const oldest = open.reduce<string | null>(
                    (best, item) => (!best || Date.parse(item.createdAt) < Date.parse(best) ? item.createdAt : best),
                    null,
                  );
                  const selected = query.company === entry.companyId;
                  return (
                    <li key={entry.companyId} className="border-t border-border first:border-t-0">
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => update({ company: selected ? null : entry.companyId })}
                        className={cn(
                          "flex min-h-11 w-full items-center gap-2.5 rounded-md px-1 py-2 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                          selected && "bg-accent",
                        )}
                      >
                        <CompanyPatternIcon
                          companyName={company.name}
                          logoUrl={company.logoUrl}
                          className="size-7 shrink-0 rounded-md text-(length:--text-micro)"
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate text-sm font-medium text-foreground">{company.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {open.length === 0
                              ? t("myDecisions.rail.companyNone")
                              : urgent > 0
                                ? t("myDecisions.rail.companySubUrgent", { age: ageText(oldest), count: urgent })
                                : t("myDecisions.rail.companySub", { age: ageText(oldest) })}
                          </span>
                        </span>
                        {open.length > 0 ? <CountPill count={open.length} /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <p className="text-xs leading-relaxed text-muted-foreground">{t("myDecisions.rail.sameCounts")}</p>
            </section>
          ) : null}
          <section className={cn(SECTION, "gap-2.5 text-sm leading-relaxed")} aria-labelledby="my-decisions-how-title">
            <h2 id="my-decisions-how-title" className="font-semibold text-foreground">
              {t("myDecisions.rail.how")}
            </h2>
            <ul className="flex list-disc flex-col gap-1.5 pl-4 text-muted-foreground">
              {(["rule1", "rule2", "rule3", "rule4", "rule5"] as const).map((rule) => (
                <li key={rule}>{t(`myDecisions.rail.${rule}`)}</li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
