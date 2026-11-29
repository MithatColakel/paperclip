import { useId } from "react";
import type { BusinessFinanceSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { FinancePill, SourceStatusPill } from "./FinanceBits";
import { FINANCE_SOURCES_PATH } from "./finance-model";
import { useOverviewFormat } from "./overview-format";

type FreshnessRow = BusinessFinanceSummary["freshness"][number];

/**
 * Fork (finance): "Rakamlar ne kadar güncel?" of Genel bakış (draft FinansGenel, resolution 12 of doc §11.4: the six
 * source statuses, "Girilmedi" for a missing invoice). Each source with its status and when its last data arrived, or
 * how many days are missing since its last data day; a manual source names its invoices not entered this month and
 * Paperclip's own record says it is automatic. "Kaynakları aç" leads to Kaynaklar.
 */
export function FreshnessList({ rows, timeZone }: { rows: readonly FreshnessRow[]; timeZone: string }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();

  const meta = (row: FreshnessRow): string => {
    if (row.mode === "manual") {
      const vendors = row.reminders ?? [];
      return vendors.length > 0
        ? t("financeOverview.freshness.reminders", { count: vendors.length, vendors: vendors.join(", ") })
        : t("financeOverview.freshness.manual");
    }
    if (row.mode === "internal") return t("financeOverview.freshness.internal");
    if (row.missingDays > 0) {
      return row.lastDataDay
        ? t("financeOverview.freshness.missing", { count: row.missingDays, day: fmt.day(row.lastDataDay) })
        : t("financeOverview.freshness.missingNoDay", { count: row.missingDays });
    }
    if (row.lastSuccessAt) return t("financeOverview.freshness.lastData", { when: fmt.when(row.lastSuccessAt, timeZone) });
    if (row.lastDataDay) return t("financeOverview.freshness.lastDataDay", { day: fmt.day(row.lastDataDay) });
    return t("financeOverview.freshness.noData");
  };

  return (
    <section
      aria-labelledby={titleId}
      data-finance-block="freshness"
      className="flex flex-col gap-1 rounded-xl border border-border bg-card px-5 py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
        <h2 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeOverview.freshness.title")}
        </h2>
        <Link to={FINANCE_SOURCES_PATH} className="text-(length:--text-compact) font-medium underline-offset-4 hover:underline">
          {t("financeOverview.freshness.openSources")}
        </Link>
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("financeOverview.freshness.empty")}</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((row) => (
            <li
              key={row.sourceId}
              data-finance-freshness={row.sourceId}
              className="flex items-start justify-between gap-3 border-t border-border/60 py-2.5"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-sm font-medium text-foreground">{row.name}</span>
                <span className="text-(length:--text-compact) text-muted-foreground">{meta(row)}</span>
              </span>
              {row.mode === "manual" && (row.reminders?.length ?? 0) > 0 ? (
                <FinancePill tone="warn" data-finance-status="not_entered">
                  {t("financeOverview.freshness.notEntered")}
                </FinancePill>
              ) : (
                <SourceStatusPill status={row.displayStatus} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
