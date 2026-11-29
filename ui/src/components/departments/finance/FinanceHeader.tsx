import { useEffect, useMemo } from "react";
import { CalendarDays, ChevronDown } from "lucide-react";
import {
  formatPeriodLabel,
  type BusinessDay,
  type BusinessFinanceAccess,
  type BusinessFinanceTab,
  type BusinessMonth,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useBreadcrumbs } from "../../../context/BreadcrumbContext";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import {
  FINANCE_PATH,
  currentFinanceMonth,
  financeHomePath,
  financeMonthOptions,
  financeTabPath,
  financeToneStyle,
  financeVisibleTabs,
} from "./finance-model";
import { useFinanceFormat } from "./finance-format";
import { AllCompaniesLink } from "./AllCompaniesLink";

export interface FinancePeriod {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  /** Null: back to the current month (the default, which leaves `?month=` out). */
  onChange: (month: BusinessMonth | null) => void;
}

/** A tab's count from `GET /access` (amber when it asks for attention, grey otherwise). */
function tabCount(access: BusinessFinanceAccess, tab: BusinessFinanceTab): { count: number; warn: boolean; noun: string } | null {
  const counts = access.counts;
  if (!counts) return null;
  if (tab === "sources" && counts.sourcesNeedingAttention > 0) return { count: counts.sourcesNeedingAttention, warn: true, noun: "sources" };
  if (tab === "budget" && counts.areasOver > 0) return { count: counts.areasOver, warn: true, noun: "budget" };
  if (tab === "returns" && counts.openStopCards > 0) return { count: counts.openStopCards, warn: false, noun: "returns" };
  return null;
}

/** The period menu (`?month=`); Tüm şirketler reuses it (phase 1b). */
export function PeriodPicker({ period }: { period: FinancePeriod }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const label = formatPeriodLabel(period.month, period.asOfDay, fmt.locale);
  const options = useMemo(() => financeMonthOptions(period.asOfDay), [period.asOfDay]);
  const current = currentFinanceMonth(period.asOfDay);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" aria-label={t("finance.header.period", { period: label })}>
          <CalendarDays aria-hidden="true" />
          <span>{label}</span>
          <ChevronDown aria-hidden="true" className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" aria-label={t("finance.header.periodMenu")}>
        <DropdownMenuRadioGroup
          value={period.month}
          onValueChange={(value) => period.onChange(value === current ? null : value)}
        >
          {options.map((month) => (
            <DropdownMenuRadioItem key={month} value={month}>
              {fmt.month(month)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Fork (finance): FinansBaslik (doc §11.1). The title, the active tab's subtitle, the currency, the period picker
 * (pages that read a month) and the tab bar: only the tabs the person may see that have a page in this build, with
 * their counts. The live shell's breadcrumb gets "Finans › {tab} › {crumb}". The draft-only "Değerler örnektir" pill
 * is dropped; the bell and search come from the shell.
 */
export function FinanceHeader({
  access,
  tab,
  crumb = null,
  period = null,
}: {
  access: BusinessFinanceAccess;
  tab: BusinessFinanceTab;
  /** A sub-page under the tab (a source's flow): its name ends the breadcrumb. */
  crumb?: string | null;
  period?: FinancePeriod | null;
}) {
  const { t } = useForkTranslation();
  const { setBreadcrumbs } = useBreadcrumbs();
  const tabs = financeVisibleTabs(access);
  const home = financeHomePath(access) ?? FINANCE_PATH;
  const tabLabel = t(`finance.tabs.${tab}.label`);
  const tabHref = financeTabPath(tab);

  useEffect(() => {
    const root = { label: t("finance.header.title"), href: home };
    setBreadcrumbs(
      crumb
        ? [root, { label: tabLabel, ...(tabHref ? { href: tabHref } : {}) }, { label: crumb }]
        : [root, { label: tabLabel }],
    );
  }, [crumb, home, setBreadcrumbs, t, tabHref, tabLabel]);

  return (
    <header className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <h1 className="text-2xl font-semibold text-foreground">{t("finance.header.title")}</h1>
          <p className="text-sm text-muted-foreground">{t(`finance.tabs.${tab}.subtitle`)}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Fork (finance, phase 1b): "Tüm şirketler" for owners of several companies. */}
          <AllCompaniesLink access={access} />
          <span className="text-(length:--text-compact) text-muted-foreground">{t("finance.header.currency")}</span>
          {period ? <PeriodPicker period={period} /> : null}
        </div>
      </div>
      {tabs.length > 0 ? (
        <nav aria-label={t("finance.header.sections")} className="flex flex-wrap gap-5 border-b border-border">
          {tabs.map((key) => {
            const path = financeTabPath(key);
            if (!path) return null;
            const active = key === tab;
            const count = tabCount(access, key);
            return (
              <Link
                key={key}
                to={path}
                aria-current={active ? "page" : undefined}
                data-finance-tab={key}
                className={cn(
                  "-mb-px inline-flex min-h-10 items-center gap-2 border-b-2 px-0.5 py-2 text-sm",
                  active
                    ? "border-foreground font-semibold text-foreground"
                    : "border-transparent font-medium text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`finance.tabs.${key}.label`)}
                {count ? (
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-xs font-semibold",
                      count.warn ? "status-chip status-chip-strong border" : "bg-muted text-foreground",
                    )}
                    style={count.warn ? financeToneStyle("warn") : undefined}
                  >
                    <span aria-hidden="true">{count.count}</span>
                    <span className="sr-only">{t(`finance.header.counts.${count.noun}`, { count: count.count })}</span>
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
      ) : null}
    </header>
  );
}
