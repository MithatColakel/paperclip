import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import {
  businessAddMonths,
  compareCents,
  type BusinessCents,
  type BusinessFinanceCompaniesSummary,
  type BusinessMonth,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { FinancePill } from "./FinanceBits";
import { ChangePill } from "./OverviewTiles";
import { FINANCE_OVERVIEW_PATH, financeToneStyle } from "./finance-model";
import { useOverviewFormat } from "./overview-format";
import {
  PROFIT_TREND_TONE,
  companyDataHealth,
  companyDecisionsPath,
  companyOverviewPath,
  companySetupPath,
  companySourcesPath,
  profitBars,
  profitChartMode,
  profitTrend,
  spentShare,
  type ProfitBar,
} from "./overview-model";
// Fork (finance, phase-2 integration): the ad return line with the month's verdict counts (draft FinansSirketler).
import { companyAdReturnLine } from "./overview-model";
import { RETURNS_VERDICT_TONE } from "./returns-model";

export type CompanySummaryEntry = BusinessFinanceCompaniesSummary["companies"][number];

/** The company's letter in a small square (the drafts' avatar). */
export function CompanyMark({ name, muted = false }: { name: string; muted?: boolean }) {
  const { i18n } = useForkTranslation();
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-md text-(length:--text-compact) font-bold",
        muted ? "border border-dashed border-muted-foreground bg-background text-muted-foreground" : "bg-foreground text-background",
      )}
    >
      {name.trim().charAt(0).toLocaleUpperCase(i18n.language) || "?"}
    </span>
  );
}

/** One bar with its value: up from the zero line for a profit, down for a loss. */
function BarColumn({ bar, half }: { bar: ProfitBar; half: "up" | "down" }) {
  const fmt = useOverviewFormat();
  const value = <span className="text-xs font-semibold text-foreground tabular-nums">{fmt.thousands(bar.profitCents)}</span>;
  const show = half === "up" ? !bar.negative : bar.negative;
  return (
    <div className={cn("flex h-full min-w-0 flex-1 flex-col items-center gap-1", half === "up" ? "justify-end" : "justify-start")}>
      {half === "up" && show ? value : null}
      {show ? (
        <span
          className={cn("status-fill w-full max-w-9", half === "up" ? "rounded-t" : "rounded-b")}
          style={{ height: `${bar.height}%`, ...financeToneStyle(bar.negative ? "danger" : "ok") }}
        />
      ) : null}
      {half === "down" && show ? value : null}
    </div>
  );
}

/**
 * The six months as a picture (doc §11.3: a box with `role="img"` and a text alternative): profit bars up from the
 * zero line, loss bars down from it, on the scale every card shares ("grafikler aynı ölçekte").
 */
function ProfitChart({ name, points, scale }: { name: string; points: ReadonlyArray<{ month: string; profitCents: BusinessCents }>; scale: BusinessCents }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const bars = profitBars(points, scale);
  const mode = profitChartMode(points);
  const label = t("financeOverview.companies.chartLabel", {
    name,
    values: bars.map((bar) => t("financeOverview.companies.chartValue", { month: fmt.month(bar.month), value: fmt.thousands(bar.profitCents) })).join(", "),
  });
  const months = (
    <div aria-hidden="true" className="flex gap-2 px-0.5">
      {bars.map((bar) => (
        <span key={bar.month} className="min-w-0 flex-1 text-center text-xs text-muted-foreground">
          {fmt.monthShort(bar.month)}
        </span>
      ))}
    </div>
  );
  const row = (half: "up" | "down", height: string) => (
    <div className={cn("flex gap-2 px-0.5", height)}>
      {bars.map((bar) => (
        <BarColumn key={bar.month} bar={bar} half={half} />
      ))}
    </div>
  );
  return (
    <div role="img" aria-label={label} data-finance-chart={mode} className="flex flex-col gap-1.5">
      {mode === "up" ? (
        <>
          <div className="border-b border-border">{row("up", "h-32")}</div>
          {months}
        </>
      ) : mode === "down" ? (
        <>
          {months}
          <div className="border-t border-border">{row("down", "h-32")}</div>
          <span className="rounded-lg bg-muted/50 px-2.5 py-2 text-xs leading-relaxed text-muted-foreground">
            {t("financeOverview.companies.downNote")}
          </span>
        </>
      ) : (
        <>
          <div className="border-b border-border">{row("up", "h-20")}</div>
          {row("down", "h-20")}
          {months}
        </>
      )}
    </div>
  );
}

function CardLine({
  label,
  value,
  valueNode,
  note,
  link,
  bar,
  extra,
  lineKey,
}: {
  label: string;
  value?: string;
  valueNode?: ReactNode;
  note?: string | null;
  link?: { to: string; label: string } | null;
  bar?: number | null;
  /** Fork (finance, phase-2 integration): a row under the value (the ad return line's verdict pills). */
  extra?: ReactNode;
  lineKey?: string;
}) {
  return (
    <div className="flex flex-col gap-1 border-t border-border/60 py-2.5" data-finance-company-line={lineKey}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-(length:--text-compact) text-muted-foreground">{label}</span>
        {valueNode ?? <span className="whitespace-nowrap text-sm font-semibold text-foreground tabular-nums">{value}</span>}
      </div>
      {extra}
      {bar !== null && bar !== undefined ? (
        <div aria-hidden="true" className="h-1.5 rounded-full bg-muted">
          <div className="h-1.5 rounded-full bg-foreground/70" style={{ width: `${bar}%` }} />
        </div>
      ) : null}
      {note || link ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {note ? <span className="text-xs leading-relaxed text-muted-foreground">{note}</span> : <span />}
          {link ? (
            <Link to={link.to} className="text-(length:--text-compact) font-medium underline-offset-4 hover:underline">
              {link.label}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** A company still to set up: no chart yet, the four Kurulum steps and "Kurulumu başlat". */
function SetupCard({ company, highlighted }: { company: CompanySummaryEntry; highlighted: boolean }) {
  const { t } = useForkTranslation();
  const setupPath = companySetupPath(company.issuePrefix);
  const steps = ["areas", "sources", "budget", "target"] as const;
  return (
    <article
      aria-label={company.name}
      data-finance-company-card={company.companyId}
      data-finance-company-state="setup"
      data-finance-highlighted={highlighted ? "true" : "false"}
      className={cn(
        "flex flex-col gap-3.5 rounded-xl border border-dashed bg-muted/30 px-5 py-4",
        highlighted ? "border-foreground" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2.5">
          <CompanyMark name={company.name} muted />
          <span className="text-sm font-semibold text-foreground">{company.name}</span>
        </span>
        <FinancePill tone="neutral">{t("financeOverview.companies.notSetUpPill")}</FinancePill>
      </div>
      <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-border bg-background px-4 py-6 text-center">
        <span className="text-sm font-semibold text-foreground">{t("financeOverview.companies.noChartTitle")}</span>
        <span className="text-(length:--text-compact) text-muted-foreground">{t("financeOverview.companies.noChartText")}</span>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-(length:--text-compact) font-semibold text-foreground">{t("financeOverview.companies.setupSteps")}</span>
        <ol className="flex flex-col gap-2">
          {steps.map((step, index) => (
            <li key={step} className="flex items-center gap-2.5 text-sm text-foreground">
              <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border text-xs font-semibold text-muted-foreground">
                {index + 1}
              </span>
              {t(`financeOverview.companies.steps.${step}`)}
            </li>
          ))}
        </ol>
      </div>
      <span className="text-(length:--text-compact) text-muted-foreground">{t("financeOverview.companies.firstNumbers")}</span>
      {setupPath ? (
        <Button asChild variant="cta" className="mt-auto self-start">
          <Link to={setupPath} data-finance-start-setup={company.companyId}>
            {t("financeOverview.companies.startSetup")}
            <ChevronRight aria-hidden="true" />
          </Link>
        </Button>
      ) : null}
    </article>
  );
}

/**
 * Fork (finance): one company of Tüm şirketler ("Şirket şirket: son 6 ay ve bu ay", draft FinansSirketler): its trend,
 * six months of profit or loss, this month's marketing spend against the plan, waiting money decisions, data health and
 * the way into its Finans; a company still to set up shows the Kurulum steps instead. A company with Finance on whose
 * month has no complete day yet (no `pnl`, §6.3.7) keeps its card: the chart, its waiting decisions and data health,
 * with a note that the first day is not over (review 1b #7).
 */
export function CompanyProfitCard({
  company,
  current,
  highlighted,
  scale,
  month = null,
  returnsOn = false,
}: {
  company: CompanySummaryEntry;
  /** The company the person is in now ("Finans'ı aç" instead of "Bu şirkete geç"). */
  current: boolean;
  highlighted: boolean;
  scale: BusinessCents;
  /** The page's month (`GET /api/me/business-finance/summary`), for a month without a complete day. */
  month?: BusinessMonth | null;
  /** Fork (finance, phase-2 integration): returns shipped and the server sends them (`companiesShowAdReturn`). */
  returnsOn?: boolean;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  // Setup is decided by `enabled` alone: a missing `pnl` only means the month has no complete day yet.
  if (!company.enabled) return <SetupCard company={company} highlighted={highlighted} />;
  const pnl = company.pnl ?? null;
  const points = company.sixMonths ?? [];
  const trend = profitTrend(points, pnl ? pnl.partial : true);
  const loss = pnl ? compareCents(pnl.profitCents, "0") < 0 : false;
  const previous = (month ? points.find((point) => point.month === businessAddMonths(month, -1)) : null)
    ?? (points.length > 1 ? points[points.length - 2] : null);
  const first = points[0];
  const last = points[points.length - 1];
  const health = companyDataHealth(company.dataHealth);
  const marketing = company.marketing;
  const hasPlan = marketing ? compareCents(marketing.planCents, "0") > 0 : false;
  const waiting = company.waitingMoneyDecisions ?? 0;
  const decisionsPath = companyDecisionsPath(company.issuePrefix);
  const sourcesPath = companySourcesPath(company.issuePrefix);
  const openPath = current ? FINANCE_OVERVIEW_PATH : companyOverviewPath(company.issuePrefix);
  const adReturn = returnsOn ? companyAdReturnLine(company) : null;
  // Decision 9: the row's same-days comparison (§4.1.2, §11.4 #51), so a running month is never set against a whole one;
  // only a month without a day (no comparison) falls back to the previous month's whole profit from the chart.
  const comparison = pnl ? (company.comparison ?? null) : null;
  const versus = comparison && pnl
    ? t(pnl.partial ? "financeOverview.companies.captionSameDay" : "financeOverview.companies.captionMonth", {
        month: fmt.monthName(comparison.previousMonth),
        amount: fmt.money(comparison.previousProfitCents),
      })
    : previous
      ? t("financeOverview.companies.captionPrevious", { month: fmt.monthName(previous.month), amount: fmt.money(previous.profitCents) })
      : null;
  const caption = [
    pnl
      ? t(loss ? "financeOverview.companies.captionLoss" : "financeOverview.companies.captionProfit", {
          month: fmt.monthName(pnl.throughDay.slice(0, 7)),
          amount: fmt.money(pnl.profitCents),
        })
      : month
        ? t("financeOverview.companies.captionNoDay", { month: fmt.monthName(month) })
        : t("financeOverview.companies.captionNoDayPlain"),
    versus,
  ]
    .filter(Boolean)
    .join(" ");
  const range =
    first && last && points.length > 1
      ? t("financeOverview.companies.captionRange", { first: fmt.thousands(first.profitCents), last: fmt.thousands(last.profitCents) })
      : null;

  return (
    <article
      aria-label={company.name}
      data-finance-company-card={company.companyId}
      data-finance-company-state={pnl ? "ready" : "no-day"}
      data-finance-highlighted={highlighted ? "true" : "false"}
      className={cn("flex flex-col gap-3.5 rounded-xl border bg-card px-5 py-4", highlighted ? "border-foreground" : "border-border")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2.5">
          <CompanyMark name={company.name} />
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-semibold text-foreground">{company.name}</span>
            {current ? <span className="text-xs text-muted-foreground">{t("financeOverview.companies.currentCompany")}</span> : null}
          </span>
        </span>
        {trend ? (
          <FinancePill tone={PROFIT_TREND_TONE[trend]} data-finance-trend={trend}>
            {t(`financeOverview.companies.trend.${trend}`)}
          </FinancePill>
        ) : null}
      </div>
      {points.length > 0 ? <ProfitChart name={company.name} points={points} scale={scale} /> : null}
      <span
        data-finance-company-caption=""
        className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-(length:--text-compact) leading-relaxed text-foreground"
      >
        <span>{caption}</span>
        {comparison && comparison.profitChangePercent !== null ? <ChangePill value={comparison.profitChangePercent} goodWhenUp /> : null}
        {range ? <span>{range}</span> : null}
      </span>
      <div className="flex flex-col">
        <CardLine
          label={t("financeOverview.companies.marketingLine")}
          value={!marketing && !pnl ? "—" : fmt.money(marketing?.spentCents ?? "0")}
          bar={marketing && hasPlan ? spentShare(marketing.spentCents, marketing.planCents) : null}
          note={
            marketing && hasPlan
              ? t("financeOverview.companies.marketingNote", { plan: fmt.money(marketing.planCents), forecast: fmt.money(marketing.forecastCents) })
              : !marketing && !pnl
                ? t("financeOverview.companies.marketingNoDay")
                : t("financeOverview.companies.marketingNoPlan")
          }
        />
        {adReturn ? (
          <CardLine
            lineKey="ad-return"
            label={t("financeOverview.companies.adReturnLine")}
            value={fmt.ratio(adReturn.ratio)}
            extra={
              adReturn.verdicts && adReturn.verdicts.length > 0 ? (
                <span className="flex flex-wrap gap-1.5" data-finance-company-verdicts="">
                  {adReturn.verdicts.map((entry) => (
                    <FinancePill key={entry.verdict} tone={RETURNS_VERDICT_TONE[entry.verdict]} data-finance-verdict-count={entry.verdict}>
                      {t(`financeReturns.verdictCount.${entry.verdict}`, { count: entry.count })}
                    </FinancePill>
                  ))}
                </span>
              ) : null
            }
            note={
              adReturn.ratio === null
                ? t("financeOverview.companies.adReturnNone")
                : adReturn.verdicts && adReturn.verdicts.length > 0
                  ? t("financeOverview.companies.verdictsNote")
                  : t("financeOverview.companies.noVerdicts")
            }
          />
        ) : null}
        <CardLine
          label={t("financeOverview.companies.waitingLine")}
          value={fmt.count(waiting)}
          note={waiting > 0 ? t("financeOverview.companies.waitingNote") : null}
          link={waiting > 0 && decisionsPath ? { to: decisionsPath, label: t("financeOverview.companies.openDecisions") } : null}
        />
        <CardLine
          label={t("financeOverview.companies.dataLine")}
          valueNode={
            <FinancePill tone={health.tone} data-finance-health={health.kind}>
              {health.kind === "ok" ? t("financeOverview.companies.data.ok") : t(`financeOverview.companies.data.${health.kind}`, { count: health.count })}
            </FinancePill>
          }
          note={health.kind === "ok" ? t("financeOverview.companies.data.okNote") : null}
          link={sourcesPath ? { to: sourcesPath, label: t("financeOverview.companies.openSources") } : null}
        />
      </div>
      {openPath ? (
        <Button asChild variant={current ? "cta" : "outline"} className="mt-auto self-start">
          <Link to={openPath} data-finance-open-company={company.companyId}>
            {current ? t("financeOverview.companies.openFinance") : t("financeOverview.companies.switchCompany")}
            <ChevronRight aria-hidden="true" />
          </Link>
        </Button>
      ) : null}
    </article>
  );
}
