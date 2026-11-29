import { useId } from "react";
import { ChartLine } from "lucide-react";
import type { BusinessLongTermView } from "@paperclipai/shared";
import { EmptyState } from "../../EmptyState";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { financeToneIconColor, financeToneStyle } from "./finance-model";
import { ExpectedVerdictPill, longTermRowSub } from "./LongTermBits";
import {
  longTermCell,
  longTermExpected,
  longTermExpectedCell,
  type LongTermCell,
  type LongTermExpected,
  type LongTermRow,
} from "./long-term-model";
import { useOverviewFormat } from "./overview-format";
import { BrandSearchMark, ReturnsVerdictPill } from "./ReturnsBits";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * One age's "Her 1 $" value: a measured value that brought the spend back is green and bold (the draft), a forecast is
 * muted with "tahmini" under it, a measured one says "ölçülen" where the column mixes both, and an age without a value
 * reads "—".
 */
function RatioCell({ cell, note }: { cell: LongTermCell; note: boolean }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  if (cell.ratio === null) {
    return (
      <span className="text-muted-foreground" data-finance-long-term-cell={cell.ageDays} data-measured="none">
        —
      </span>
    );
  }
  const strong = cell.measured && cell.back;
  return (
    <span className="flex flex-col items-end gap-0.5" data-finance-long-term-cell={cell.ageDays} data-measured={cell.measured ? "measured" : "estimated"}>
      <span
        className={cn("tabular-nums", strong ? "font-semibold" : "font-medium", cell.measured ? "text-foreground" : "text-muted-foreground")}
        style={strong ? { color: financeToneIconColor("ok") } : undefined}
      >
        {fmt.ratio(cell.ratio)}
      </span>
      {note ? (
        <span className={cn("text-xs", cell.measured && "text-muted-foreground")} style={cell.measured ? undefined : { color: financeToneIconColor("warn") }}>
          {cell.measured ? t("financeLongTerm.table.measured") : t("financeLongTerm.table.estimated")}
        </span>
      ) : null}
    </span>
  );
}

/** Why a row has no forecast, under its "Tahmin yok" pill; null for a forecast or a new (Erken) campaign. */
export function noForecastNote(expected: LongTermExpected, minHistory: { months: number }, t: Translate): string | null {
  if (expected.kind !== "none") return null;
  if (expected.reason === "history_too_short") return t("financeLongTerm.table.historyShort", { months: minHistory.months });
  if (expected.reason === "no_ratio60") return t("financeLongTerm.table.noRatio60");
  if (expected.reason === "no_multiplier") return t("financeLongTerm.table.noMultiplier");
  return null;
}

/**
 * Fork (finance, phase 3): "Her 1 $, zamanla" (draft FinansUzunVade, doc §6.5). One row per ad campaign in the server's
 * order: its product and channel, the "Dikkat" mark of a brand-search campaign, the measured 60-day value, the 6-month
 * value marked measured or estimated, the 12-month forecast, the solid 60-day verdict and the dashed "12 ayda beklenen"
 * (or why there is no forecast, such as fewer than 6 months of history). Picking a row opens its detail below.
 */
export function LongTermTable({
  rows,
  products,
  selectedId,
  onSelect,
  minHistory,
}: {
  rows: readonly LongTermRow[];
  /** The view's products (`name` null for one the viewer may not read). */
  products: BusinessLongTermView["products"];
  selectedId: string | null;
  onSelect: (campaignId: string) => void;
  minHistory: { days: number; months: number };
}) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const head = "px-3 py-2.5 font-medium";

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2" data-finance-long-term-table="">
      <h2 id={titleId} className="text-base font-semibold text-foreground">
        {t("financeLongTerm.table.title")}
      </h2>
      <span className="text-(length:--text-compact) text-muted-foreground">{t("financeLongTerm.table.sub")}</span>
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border" data-finance-long-term-empty="">
          <EmptyState icon={ChartLine} title={t("financeLongTerm.table.emptyTitle")} message={t("financeLongTerm.table.emptyText")} />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-260 border-collapse text-sm">
            <thead>
              <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-4 py-2.5 font-medium">{t("financeLongTerm.table.campaign")}</th>
                <th scope="col" className={cn(head, "text-right")}>{t("financeLongTerm.table.d60")}</th>
                <th scope="col" className={cn(head, "text-right")}>{t("financeLongTerm.table.m6")}</th>
                <th scope="col" className={cn(head, "text-right")}>{t("financeLongTerm.table.m12")}</th>
                <th scope="col" className={head}>{t("financeLongTerm.table.verdict60")}</th>
                <th scope="col" className={head}>{t("financeLongTerm.table.expected12")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const active = row.campaignId === selectedId;
                const sub = longTermRowSub(row, products, t);
                const expected = longTermExpected(row);
                const note = noForecastNote(expected, minHistory, t);
                return (
                  <tr
                    key={row.campaignId}
                    className={cn("border-t border-border align-middle", active && "bg-muted/60")}
                    data-finance-long-term-row={row.campaignId}
                  >
                    <th scope="row" className="px-4 py-2 text-left font-normal">
                      <button
                        type="button"
                        aria-pressed={active}
                        aria-label={t("financeLongTerm.table.select", { name: row.name })}
                        onClick={() => onSelect(row.campaignId)}
                        className="flex min-h-11 min-w-52 items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span aria-hidden="true" className={cn("h-9 w-1 shrink-0 rounded-full", active ? "bg-foreground" : "bg-transparent")} />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className={cn("text-sm text-foreground", active ? "font-semibold" : "font-medium")}>{row.name}</span>
                          <span className="text-xs text-muted-foreground" data-finance-long-term-sub="">
                            {sub}
                          </span>
                          {row.brandSearch ? <BrandSearchMark /> : null}
                        </span>
                      </button>
                    </th>
                    <td className="px-3 py-3 text-right">
                      <RatioCell cell={longTermCell(row, 60)} note={false} />
                    </td>
                    <td className="px-3 py-3 text-right">
                      <RatioCell cell={longTermCell(row, 180)} note />
                    </td>
                    <td className="px-3 py-3 text-right">
                      {/* "12 ay (tahmini)": the forecast behind the expected verdict, so the two always agree. */}
                      <RatioCell cell={longTermExpectedCell(row)} note={false} />
                    </td>
                    <td className="px-3 py-3">
                      <ReturnsVerdictPill verdict={row.verdict60} />
                    </td>
                    <td className="px-3 py-3" data-finance-long-term-expected="">
                      <span className="flex flex-col items-start gap-1">
                        <ExpectedVerdictPill expected={expected} />
                        {note ? (
                          <span className="text-xs text-muted-foreground" data-finance-long-term-no-forecast={expected.kind === "none" ? (expected.reason ?? "") : ""}>
                            {note}
                          </span>
                        ) : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-(length:--text-compact) text-muted-foreground" data-finance-long-term-legend="">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="status-chip h-3 w-5.5 rounded-full border" style={financeToneStyle("ok")} />
          {t("financeLongTerm.table.legendSolid")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="h-3 w-5.5 rounded-full border border-dashed bg-card" style={{ borderColor: financeToneIconColor("ok") }} />
          {t("financeLongTerm.table.legendDashed")}
        </span>
      </p>
    </section>
  );
}
