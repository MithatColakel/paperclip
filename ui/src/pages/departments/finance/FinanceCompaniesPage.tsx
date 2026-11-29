import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Building2, ChevronRight, Info, Lock } from "lucide-react";
import { compareCents, formatPeriodLabel, type BusinessFinanceCompaniesSummary } from "@paperclipai/shared";
import { Link, useSearchParams } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { EmptyState } from "../../../components/EmptyState";
import { PageSkeleton } from "../../../components/PageSkeleton";
import { CompanyMark, CompanyProfitCard, type CompanySummaryEntry } from "../../../components/departments/finance/CompanyProfitCard";
import { FinancePill } from "../../../components/departments/finance/FinanceBits";
import { PeriodPicker, type FinancePeriod } from "../../../components/departments/finance/FinanceHeader";
import { financeErrorText } from "../../../components/departments/finance/finance-errors";
import {
  FINANCE_OVERVIEW_PATH,
  FINANCE_PATH,
  currentFinanceMonth,
  financeToneStyle,
  parseFinanceMonth,
} from "../../../components/departments/finance/finance-model";
import { useOverviewFormat } from "../../../components/departments/finance/overview-format";
import {
  browserAsOfDay,
  companiesMonthRange,
  companiesShowAdReturn,
  companiesThroughDay,
  companyDataHealth,
  companyDecisionsPath,
  companyOverviewPath,
  companySetupPath,
  orderCompanies,
  profitScale,
  summaryDayCount,
  summaryDays,
} from "../../../components/departments/finance/overview-model";
import { businessFinanceApi } from "../../../api/business-finance";
import { useBreadcrumbs } from "../../../context/BreadcrumbContext";
import { useCompany } from "../../../context/CompanyContext";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";

/** Per-company parts of a tile's note, or a count once they would not fit ("VPN 26.110 $ + B 6.840 $"). */
const MAX_NOTE_PARTS = 4;

function withMonth(params: URLSearchParams, month: string | null): URLSearchParams {
  const next = new URLSearchParams(params);
  if (month) next.set("month", month);
  else next.delete("month");
  return next;
}

function Tile({ tileKey, label, value, note, icon }: { tileKey: string; label: string; value: string; note: string; icon?: ReactNode }) {
  return (
    <div data-finance-tile={tileKey} className="flex flex-col gap-1.5 rounded-xl border border-border bg-card px-5 py-4">
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        {icon}
        {label}
      </span>
      <span className="text-2xl font-semibold text-foreground tabular-nums">{value}</span>
      {note ? <span className="text-(length:--text-compact) leading-relaxed text-foreground">{note}</span> : null}
    </div>
  );
}

function Totals({ data }: { data: BusinessFinanceCompaniesSummary }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const ready = data.companies.filter((company) => company.enabled && company.pnl);
  const enabled = data.companies.filter((company) => company.enabled);
  // Finance on but the month has no complete day yet (no `pnl`): adds nothing to the money totals (review 1b #7).
  const noDay = enabled.filter((company) => !company.pnl);
  const notReady = data.companies.filter((company) => !company.enabled);
  const partsOf = (list: CompanySummaryEntry[], render: (company: CompanySummaryEntry) => string, joiner: string) =>
    list.length > MAX_NOTE_PARTS ? t("financeOverview.companies.manyCompanies", { count: list.length }) : list.map(render).join(joiner);
  const parts = (render: (company: CompanySummaryEntry) => string, joiner: string) => partsOf(ready, render, joiner);
  const loss = compareCents(data.totals.profitCents, "0") < 0;
  return (
    <section aria-label={t("financeOverview.companies.tilesLabel")} className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile
          tileKey="income"
          label={t("financeOverview.companies.totalIncome")}
          value={fmt.money(data.totals.incomeCents)}
          note={parts((company) => `${company.name} ${fmt.money(company.pnl!.incomeCents)}`, " + ")}
        />
        <Tile
          tileKey="expense"
          label={t("financeOverview.companies.totalExpense")}
          value={fmt.money(data.totals.expenseCents)}
          note={parts((company) => `${company.name} ${fmt.money(company.pnl!.expenseCents)}`, " + ")}
        />
        <Tile
          tileKey="profit"
          label={loss ? t("financeOverview.companies.totalLoss") : t("financeOverview.companies.totalProfit")}
          value={fmt.money(data.totals.profitCents)}
          note={parts(
            (company) =>
              t(compareCents(company.pnl!.profitCents, "0") < 0 ? "financeOverview.companies.lossPart" : "financeOverview.companies.profitPart", {
                name: company.name,
                amount: fmt.money(company.pnl!.profitCents),
              }),
            " · ",
          )}
        />
        <Tile
          tileKey="waiting"
          label={t("financeOverview.companies.waiting")}
          value={fmt.count(data.totals.waitingMoneyDecisions)}
          // Waiting cards count on every company with Finance on, also one whose month has no complete day yet.
          note={partsOf(enabled, (company) => `${company.name} ${fmt.count(company.waitingMoneyDecisions ?? 0)}`, " · ")}
        />
      </div>
      <span data-finance-totals-note="" className="text-(length:--text-compact) text-muted-foreground">
        {[
          t("financeOverview.companies.enabledNote", { count: data.totals.enabledCount }),
          noDay.length > 0
            ? t("financeOverview.companies.noDayNote", { count: noDay.length, names: noDay.map((company) => company.name).join(", ") })
            : null,
          notReady.length > 0
            ? t("financeOverview.companies.notEnabledNote", { count: notReady.length, names: notReady.map((company) => company.name).join(", ") })
            : null,
        ]
          .filter(Boolean)
          .join(" ")}
      </span>
    </section>
  );
}

function CompaniesTable({
  data,
  currentCompanyId,
  selected,
  onSelect,
  returnsOn,
}: {
  data: BusinessFinanceCompaniesSummary;
  currentCompanyId: string | null;
  selected: string | null;
  onSelect: (companyId: string) => void;
  returnsOn: boolean;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const companies = orderCompanies(data.companies);
  const columns = returnsOn ? 10 : 9;
  const number = "px-2.5 py-2.5 text-right tabular-nums whitespace-nowrap";
  const head = "px-2.5 py-2 font-medium";
  return (
    <section aria-labelledby={titleId} data-finance-block="companies-table" className="min-w-0 overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
        <div className="flex flex-col gap-0.5">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {t("financeOverview.companies.tableTitle")}
          </h2>
          <span className="text-(length:--text-compact) text-muted-foreground">{t("financeOverview.companies.tableHint")}</span>
        </div>
        <span className="text-(length:--text-compact) text-muted-foreground">
          {t("financeOverview.companies.tableCount", { count: data.totals.companyCount, enabled: data.totals.enabledCount })}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead className="bg-muted/50 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={cn(head, "pl-5 text-left")}>{t("financeOverview.companies.columns.company")}</th>
              <th scope="col" className={cn(head, "text-right")}>{t("financeOverview.companies.columns.income")}</th>
              <th scope="col" className={cn(head, "text-right")}>{t("financeOverview.companies.columns.expense")}</th>
              <th scope="col" className={cn(head, "text-right")}>{t("financeOverview.companies.columns.profit")}</th>
              <th scope="col" className={cn(head, "text-right")}>{t("financeOverview.companies.columns.margin")}</th>
              <th scope="col" className={cn(head, "text-right")}>{t("financeOverview.companies.columns.marketing")}</th>
              {returnsOn ? <th scope="col" className={cn(head, "text-right")}>{t("financeOverview.companies.columns.adReturn")}</th> : null}
              <th scope="col" className={cn(head, "text-right")}>{t("financeOverview.companies.columns.waiting")}</th>
              <th scope="col" className={cn(head, "text-left")}>{t("financeOverview.companies.columns.data")}</th>
              <th scope="col" className={cn(head, "pr-5 text-right")}>
                <span className="sr-only">{t("financeOverview.companies.columns.open")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {companies.map((company) => {
              const active = company.companyId === selected;
              const current = company.companyId === currentCompanyId;
              const companyCell = (
                <th scope="row" className="py-2 pl-5 pr-2.5 text-left font-normal">
                  <button
                    type="button"
                    aria-pressed={active}
                    aria-label={t("financeOverview.companies.select", { name: company.name })}
                    onClick={() => onSelect(company.companyId)}
                    className="flex min-h-11 min-w-44 items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span aria-hidden="true" className={cn("h-8 w-1 shrink-0 rounded-full", active ? "bg-foreground" : "bg-transparent")} />
                    <CompanyMark name={company.name} muted={!company.enabled} />
                    <span className="flex min-w-0 flex-col">
                      <span className={cn("text-sm text-foreground", active ? "font-semibold" : "font-medium")}>{company.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {current ? t("financeOverview.companies.currentCompany") : company.issuePrefix ?? ""}
                      </span>
                    </span>
                  </button>
                </th>
              );
              // Setup is decided by `enabled` alone; a row without `pnl` only has no complete day yet (review 1b #7).
              if (!company.enabled) {
                const setupPath = companySetupPath(company.issuePrefix);
                return (
                  <tr key={company.companyId} data-finance-company-row={company.companyId} data-finance-company-state="setup" className={cn("border-t border-border/60", active && "bg-muted/60")}>
                    {companyCell}
                    <td colSpan={columns - 2} className="px-2.5 py-2">
                      <span className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-muted/30 px-3 py-2 text-(length:--text-compact) leading-relaxed text-foreground">
                        <Info aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                        {t("financeOverview.companies.notSetUp")}
                      </span>
                    </td>
                    <td className="py-2 pl-2.5 pr-5 text-right">
                      {setupPath ? (
                        <Button asChild variant="cta" size="sm">
                          <Link to={setupPath}>
                            {t("financeOverview.companies.startSetup")}
                            <ChevronRight aria-hidden="true" />
                          </Link>
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              }
              const pnl = company.pnl ?? null;
              const loss = pnl ? compareCents(pnl.profitCents, "0") < 0 : false;
              const health = companyDataHealth(company.dataHealth);
              const waiting = company.waitingMoneyDecisions ?? 0;
              const decisionsPath = companyDecisionsPath(company.issuePrefix);
              const openPath = current ? FINANCE_OVERVIEW_PATH : companyOverviewPath(company.issuePrefix);
              return (
                <tr
                  key={company.companyId}
                  data-finance-company-row={company.companyId}
                  data-finance-company-state={pnl ? "ready" : "no-day"}
                  className={cn("border-t border-border/60", active && "bg-muted/60")}
                >
                  {companyCell}
                  <td className={number}>{pnl ? fmt.money(pnl.incomeCents) : "—"}</td>
                  <td className={number}>{pnl ? fmt.money(pnl.expenseCents) : "—"}</td>
                  <td className={number}>
                    <span className="flex flex-col items-end">
                      <span className="font-semibold">{pnl ? fmt.money(pnl.profitCents) : "—"}</span>
                      <span className="text-xs text-muted-foreground">
                        {!pnl
                          ? t("financeOverview.companies.noDayWord")
                          : loss
                            ? t("financeOverview.companies.lossWord")
                            : t("financeOverview.companies.profitWord")}
                      </span>
                    </span>
                  </td>
                  <td className={number}>{pnl ? fmt.percent(pnl.marginPercent) : "—"}</td>
                  <td className={number}>{fmt.money(company.marketing?.spentCents ?? null)}</td>
                  {returnsOn ? <td className={number}>{fmt.ratio(company.adReturn30 ?? null)}</td> : null}
                  <td className={number}>
                    {waiting > 0 && decisionsPath ? (
                      <Link
                        to={decisionsPath}
                        aria-label={t("financeOverview.companies.waitingAria", { name: company.name, count: waiting })}
                        className="inline-flex min-w-6 items-center justify-center rounded-full bg-foreground px-2 text-xs font-semibold text-background"
                      >
                        {fmt.count(waiting)}
                      </Link>
                    ) : (
                      <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-muted px-2 text-xs font-semibold text-foreground">
                        {fmt.count(waiting)}
                      </span>
                    )}
                  </td>
                  <td className="px-2.5 py-2.5">
                    <FinancePill tone={health.tone} data-finance-health={health.kind}>
                      {health.kind === "ok" ? t("financeOverview.companies.data.ok") : t(`financeOverview.companies.data.${health.kind}`, { count: health.count })}
                    </FinancePill>
                  </td>
                  <td className="py-2.5 pl-2.5 pr-5 text-right">
                    {openPath ? (
                      <Button asChild variant="outline" size="sm">
                        <Link to={openPath} aria-label={t("financeOverview.companies.openAria", { name: company.name })}>
                          {t("financeOverview.companies.open")}
                          <ChevronRight aria-hidden="true" />
                        </Link>
                      </Button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr data-finance-company-row="total" className="border-t border-border bg-muted/50">
              <th scope="row" className="py-2.5 pl-9 pr-2.5 text-left">
                <span className="flex flex-col gap-0.5">
                  <span className="font-semibold text-foreground">{t("financeOverview.companies.total", { count: data.totals.enabledCount })}</span>
                  <span className="text-xs font-normal text-muted-foreground">{t("financeOverview.companies.totalSub")}</span>
                </span>
              </th>
              <td className={cn(number, "font-semibold")}>{fmt.money(data.totals.incomeCents)}</td>
              <td className={cn(number, "font-semibold")}>{fmt.money(data.totals.expenseCents)}</td>
              <td className={cn(number, "font-semibold")}>{fmt.money(data.totals.profitCents)}</td>
              <td />
              <td />
              {returnsOn ? <td /> : null}
              <td className={cn(number, "font-semibold")}>{fmt.count(data.totals.waitingMoneyDecisions)}</td>
              <td />
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      {returnsOn ? (
        <p className="flex items-start gap-2 border-t border-border/60 px-5 py-3 text-(length:--text-compact) leading-relaxed text-foreground">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {t("financeOverview.companies.adReturnNote")}
        </p>
      ) : null}
    </section>
  );
}

function CompaniesView() {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { selectedCompanyId } = useCompany();
  const [searchParams, setSearchParams] = useSearchParams();
  const month = parseFinanceMonth(searchParams.get("month"));
  const [picked, setPicked] = useState<string | null>(null);
  const cardsTitleId = useId();

  useEffect(() => {
    setBreadcrumbs([{ label: t("finance.header.title"), href: FINANCE_PATH }, { label: t("financeOverview.companies.crumb") }]);
  }, [setBreadcrumbs, t]);

  const query = useQuery({
    queryKey: queryKeys.businessFinance.companiesSummary(month),
    queryFn: () => businessFinanceApi.companiesSummary(month),
  });
  const data = query.data;
  const companies = useMemo(() => orderCompanies(data?.companies ?? []), [data?.companies]);
  // Phase 2: the ad return column once returns ship and the server sends `adReturn30` (none of dashes without it).
  const returnsOn = companiesShowAdReturn(data?.companies ?? []);
  const scale = useMemo(() => profitScale(data?.companies ?? []), [data?.companies]);

  const browserAsOf = useMemo(() => browserAsOfDay(), []);
  const throughDay = data ? companiesThroughDay(data.companies) : null;
  // The current month's label ends where the companies' figures end; a past month prints its name only.
  const asOfDay =
    data && data.month === currentFinanceMonth(browserAsOf) && throughDay && throughDay.startsWith(data.month) ? throughDay : browserAsOf;
  const period: FinancePeriod | null = data
    ? { month: data.month, asOfDay, onChange: (next) => setSearchParams(withMonth(searchParams, next), { replace: true }) }
    : null;
  // The footnote names the days the companies' figures cover ("Kasım 27 günlük (1–27 Kas)").
  const coveredDay = data && throughDay && throughDay.startsWith(data.month) ? throughDay : null;
  const days = data && coveredDay ? summaryDays(data.month, coveredDay) : null;
  const partial = companies.some((company) => company.pnl?.partial === true);
  const range = data ? companiesMonthRange(data.companies) : null;
  const selected =
    picked && companies.some((company) => company.companyId === picked)
      ? picked
      : companies.find((company) => company.companyId === selectedCompanyId)?.companyId ?? companies[0]?.companyId ?? null;

  return (
    <div data-finance-page="companies" className="flex flex-col gap-6 p-4 sm:p-6 md:p-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="text-2xl font-semibold text-foreground">{t("financeOverview.companies.title")}</h1>
          <div className="flex flex-wrap items-center gap-2.5">
            {data ? (
              <p className="text-sm text-muted-foreground">
                {t("financeOverview.companies.subtitle", { period: formatPeriodLabel(data.month, asOfDay, fmt.locale) })}
              </p>
            ) : null}
            <FinancePill tone="neutral">
              <Lock aria-hidden="true" className="size-3" />
              {t("financeOverview.companies.ownerOnly")}
            </FinancePill>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-(length:--text-compact) text-muted-foreground">{t("finance.header.currency")}</span>
          {period ? <PeriodPicker period={period} /> : null}
        </div>
      </header>

      {query.isLoading && !data ? (
        <PageSkeleton variant="dashboard" />
      ) : !data ? (
        <EmptyState
          icon={Building2}
          title={t("financeOverview.companies.loadError")}
          message={financeErrorText(query.error, t)}
          action={t("finance.common.retry")}
          hideActionIcon
          onAction={() => void query.refetch()}
        />
      ) : companies.length === 0 ? (
        <div role="status" data-finance-companies="empty">
          <EmptyState icon={Building2} title={t("financeOverview.companies.emptyTitle")} message={t("financeOverview.companies.emptyText")} />
        </div>
      ) : (
        <>
          <Totals data={data} />
          <CompaniesTable data={data} currentCompanyId={selectedCompanyId ?? null} selected={selected} onSelect={setPicked} returnsOn={returnsOn} />
          <section aria-labelledby={cardsTitleId} data-finance-block="company-cards" className="flex flex-col gap-3">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <h2 id={cardsTitleId} className="text-base font-semibold text-foreground">
                  {t("financeOverview.companies.cardsTitle")}
                </h2>
                {range ? (
                  <span className="text-(length:--text-compact) text-muted-foreground">
                    {t("financeOverview.companies.cardsSub", { range: fmt.monthRange(range.from, range.to) })}
                  </span>
                ) : null}
              </div>
              <span aria-hidden="true" className="inline-flex flex-wrap items-center gap-3.5 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <span className="status-fill size-2.5 rounded-sm" style={financeToneStyle("ok")} />
                  {t("financeOverview.companies.legendProfit")}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="status-fill size-2.5 rounded-sm" style={financeToneStyle("danger")} />
                  {t("financeOverview.companies.legendLoss")}
                </span>
              </span>
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {companies.map((company) => (
                <CompanyProfitCard
                  key={company.companyId}
                  company={company}
                  current={company.companyId === selectedCompanyId}
                  highlighted={company.companyId === selected}
                  scale={scale}
                  month={data.month}
                  returnsOn={returnsOn}
                />
              ))}
            </div>
            {partial && days ? (
              <span data-finance-partial="" className="text-(length:--text-compact) text-muted-foreground">
                {t("financeOverview.companies.partialNote", {
                  month: fmt.monthName(data.month),
                  count: summaryDayCount(data.month, days.throughDay),
                  range: fmt.dayRange(days.firstDay, days.throughDay),
                })}
              </span>
            ) : null}
          </section>
        </>
      )}

      <p className="flex items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-3.5 text-sm leading-relaxed text-foreground">
        <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        {t("financeOverview.companies.closingNote")}
      </p>
    </div>
  );
}

/**
 * Fork (finance): Tüm şirketler, `/:prefix/finance/companies` (doc §11.1, §6.3.7, draft FinansSirketler). The profit
 * and loss of every live company the person owns, read per person (`GET /api/me/business-finance/summary`, each
 * company with its own owner check, nothing written): totals, one row and one card per company, and "Kurulumu başlat"
 * where Finans is not set up. Not a company tab: it works whatever the current company's Finans state.
 */
export function FinanceCompaniesPage() {
  return <CompaniesView />;
}
