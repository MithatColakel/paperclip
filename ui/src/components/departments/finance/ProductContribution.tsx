import { useId } from "react";
import type { BusinessFinanceSummary, PnlResult } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { useOverviewFormat } from "./overview-format";
import { percentWidth, productContributionRows, type ProductContributionRow } from "./overview-model";

const NUMBER = "px-3 py-2.5 text-right tabular-nums whitespace-nowrap";

/**
 * Fork (finance): "Ürün ürün" of Genel bakış (doc §4.1.1, draft FinansGenel). Each product's income, the costs booked
 * to it (with their lines), its contribution and its share of income, then "Ortak giderler" (rows without a product
 * and the AI line, which is not split by product) and the total. Contributions plus the shared row equal the profit.
 */
export function ProductContribution({
  summary,
  pnl,
}: {
  summary: Pick<BusinessFinanceSummary, "products" | "shared">;
  pnl: Pick<PnlResult, "income" | "expense" | "profitCents">;
}) {
  const { t, i18n } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const rows = productContributionRows(summary);

  const linesNote = (row: ProductContributionRow) =>
    row.lines
      .map((line, index) => {
        const word = t(`financeOverview.shortLines.${line.key}`, { defaultValue: line.label });
        const label = index === 0 ? word.charAt(0).toLocaleUpperCase(i18n.language) + word.slice(1) : word;
        return `${label} ${fmt.dollars(line.cents)}`;
      })
      .join(" · ");

  return (
    <section
      aria-labelledby={titleId}
      data-finance-block="products"
      className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeOverview.products.title")}
        </h2>
        <span className="text-(length:--text-compact) text-muted-foreground">{t("financeOverview.products.explain")}</span>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 pb-4 text-sm text-muted-foreground">{t("financeOverview.products.none")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">{t("financeOverview.products.caption")}</caption>
            <thead className="bg-muted/50 text-xs font-medium text-muted-foreground">
              <tr>
                <th scope="col" className="px-5 py-2 text-left font-medium">
                  {t("financeOverview.products.product")}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t("financeOverview.products.income")}
                </th>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  {t("financeOverview.products.direct")}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t("financeOverview.products.contribution")}
                </th>
                <th scope="col" className="px-5 py-2 text-left font-medium">
                  {t("financeOverview.products.share")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} data-finance-product={row.id} className="border-t border-border/60">
                  <th scope="row" className="px-5 py-2.5 text-left font-medium text-foreground">
                    {row.shared ? t("financeOverview.products.shared") : row.name}
                  </th>
                  <td className={NUMBER}>{row.incomeCents === null ? "—" : fmt.money(row.incomeCents)}</td>
                  <td className="px-3 py-2.5">
                    <span className="flex min-w-40 flex-col gap-0.5">
                      <span className="tabular-nums">{fmt.money(row.directCents)}</span>
                      {row.lines.length > 0 ? <span className="text-xs text-muted-foreground">{linesNote(row)}</span> : null}
                    </span>
                  </td>
                  <td className={cn(NUMBER, "font-semibold")}>{fmt.money(row.contributionCents)}</td>
                  <td className="px-5 py-2.5">
                    {row.shared ? null : (
                      <span className="flex min-w-28 items-center gap-2">
                        <span aria-hidden="true" className="h-1.5 flex-1 rounded-full bg-muted">
                          <span className="block h-1.5 rounded-full bg-foreground/70" style={{ width: `${percentWidth(row.sharePercent)}%` }} />
                        </span>
                        <span className="w-10 text-right text-(length:--text-compact) text-muted-foreground tabular-nums">
                          {fmt.percent(row.sharePercent)}
                        </span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr data-finance-product="total" className="border-t border-border bg-muted/50 font-semibold">
                <th scope="row" className="px-5 py-2.5 text-left">
                  {t("financeOverview.products.total")}
                </th>
                <td className={NUMBER}>{fmt.money(pnl.income.totalCents)}</td>
                <td className="px-3 py-2.5 tabular-nums">{fmt.money(pnl.expense.totalCents)}</td>
                <td className={NUMBER}>{fmt.money(pnl.profitCents)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
