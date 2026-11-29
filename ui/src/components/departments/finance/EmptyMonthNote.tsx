import type { BusinessFinanceSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { FINANCE_SOURCES_PATH } from "./finance-model";
import { emptyMonthReason } from "./overview-model";

/**
 * Fork (finance): a month of Genel bakış without a single figure (desktop and phone): why it is empty (not started,
 * its first day not over, or no rows yet) and the way to Kaynaklar, instead of a page of zeros.
 */
export function EmptyMonthNote({ summary }: { summary: Pick<BusinessFinanceSummary, "month" | "asOfDay"> }) {
  const { t } = useForkTranslation();
  const reason = emptyMonthReason(summary.month, summary.asOfDay);
  return (
    <section
      role="status"
      data-finance-empty={reason}
      className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-border bg-muted/30 px-5 py-6"
    >
      <h2 className="text-base font-semibold text-foreground">{t("financeOverview.empty.title")}</h2>
      <p className="max-w-2xl text-sm text-muted-foreground">{t(`financeOverview.empty.${reason}`)}</p>
      {reason === "noData" ? (
        <Button asChild variant="outline" size="sm">
          <Link to={FINANCE_SOURCES_PATH}>{t("financeOverview.empty.openSources")}</Link>
        </Button>
      ) : null}
    </section>
  );
}
