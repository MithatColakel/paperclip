import { useId } from "react";
import { formatRatio, type BusinessBudgetsView } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { FinancePill } from "./FinanceBits";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";
import {
  REQUEST_RESULT_TONE,
  budgetHistoryExplanation,
  budgetHistoryRows,
  budgetHistorySummary,
  budgetHistoryTargets,
  instantDay,
  type BudgetHistoryExplanation,
  type BudgetHistoryRow,
} from "./history-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** "Sonuçlanan 2 istek: 1 tuttu · 1 kısmen" (only the parts that are not zero), or "Henüz sonuçlanan istek yok". */
function summaryText(view: Pick<BusinessBudgetsView, "history" | "historySummary">, t: Translate): string {
  const summary = budgetHistorySummary(view);
  if (summary.settled === 0) return t("financeHistory.history.summaryNone");
  const parts = [
    summary.met > 0 ? t("financeHistory.history.summaryMet", { count: summary.met }) : null,
    summary.partial > 0 ? t("financeHistory.history.summaryPartial", { count: summary.partial }) : null,
    summary.missed > 0 ? t("financeHistory.history.summaryMissed", { count: summary.missed }) : null,
  ].filter((part): part is string => part !== null);
  return t("financeHistory.history.summary", { count: summary.settled, parts: parts.join(" · ") });
}

function metaText(row: BudgetHistoryRow, fmt: FinanceFormat, t: Translate): string {
  const month = fmt.month(row.month);
  const day = instantDay(row.decidedAt);
  const name = row.decidedByName?.trim() || null;
  if (name && day) return t("financeHistory.history.meta", { month, name, day: fmt.day(day) });
  if (day) return t("financeHistory.history.metaNoName", { month, day: fmt.day(day) });
  if (name) return t("financeHistory.history.metaNoDay", { month, name });
  return t("financeHistory.history.metaMonth", { month });
}

function expectedText(row: BudgetHistoryRow, fmt: FinanceFormat, t: Translate): string {
  const targets = budgetHistoryTargets(row.expected);
  const parts = [
    targets.subscribers !== null ? t("financeHistory.history.expectedSubscribers", { count: fmt.count(targets.subscribers) }) : null,
    targets.ratio60Min !== null
      ? t("financeHistory.history.expectedRatio", { ratio: formatRatio(targets.ratio60Min, { locale: fmt.locale }) })
      : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : t("financeHistory.history.expectedNone");
}

/** The figures of the budget month: the spend, then the new subscribers and the 60-day return once they are known. */
function actualFigures(row: BudgetHistoryRow, fmt: FinanceFormat, t: Translate): string | null {
  if (row.result === "not_started") return null;
  const parts = [
    t("financeHistory.history.actualSpent", { amount: fmt.money(row.actual.spentCents) }),
    row.actual.newSubscribers !== null ? t("financeHistory.history.actualSubscribers", { count: fmt.count(row.actual.newSubscribers) }) : null,
    row.actual.ratio60 !== null
      ? t("financeHistory.history.actualRatio", { ratio: formatRatio(row.actual.ratio60, { locale: fmt.locale }) })
      : null,
  ].filter((part): part is string => part !== null);
  return parts.join(" · ");
}

function explanationText(explanation: BudgetHistoryExplanation, fmt: FinanceFormat, t: Translate): string | null {
  switch (explanation.kind) {
    case "notStarted":
      return t("financeHistory.history.notStarted");
    case "running":
      return t("financeHistory.history.running", { day: fmt.day(explanation.finalDay) });
    case "notEvaluatedNoTarget":
      return t("financeHistory.history.notEvaluatedNoTarget");
    case "notEvaluated":
      return t("financeHistory.history.notEvaluated");
    case "missed":
      return t("financeHistory.history.missed");
    case "partial":
      return t(
        explanation.missed === "both"
          ? "financeHistory.history.partialBoth"
          : explanation.missed === "subscribers"
            ? "financeHistory.history.partialSubscribers"
            : "financeHistory.history.partialRatio",
      );
    case "met":
      return null;
  }
}

/**
 * Fork (finance, phase 2): "Önceki bütçe istekleri: beklenen ne idi, ne oldu?" on Bütçe (doc §4.8, §11.1, draft
 * FinansButce). Every approved request with what it expected and what happened (`GET /budgets` `history`, computed on
 * the server with the shared `requestResult`), the result pill ("Tuttu", "Kısmen", "Tutmadı", "Sürüyor", "Başlamadı",
 * "Ölçülmedi") and the count of the settled ones. A running request says when its 60-day result becomes final. The page
 * shows it once returns ship (`BUSINESS_FINANCE_FEATURES.returns`, §11.3).
 */
export function BudgetHistory({ view }: { view: Pick<BusinessBudgetsView, "history" | "historySummary" | "asOfDay"> }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const rows = budgetHistoryRows(view.history);
  return (
    <section aria-labelledby={titleId} data-finance-history="" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {t("financeHistory.history.title")}
          </h2>
          <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeHistory.history.intro")}</p>
        </div>
        {rows.length > 0 ? (
          <span className="text-(length:--text-compact) font-medium text-foreground" data-finance-history-summary="">
            {summaryText(view, t)}
          </span>
        ) : null}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-5 py-4 text-sm text-muted-foreground" data-finance-history-empty="">
          {t("financeHistory.history.empty")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-180 border-collapse text-sm" aria-label={t("financeHistory.history.tableLabel")}>
            <thead>
              <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-4 py-2.5 font-medium">{t("financeHistory.history.columns.request")}</th>
                <th scope="col" className="px-3 py-2.5 font-medium">{t("financeHistory.history.columns.expected")}</th>
                <th scope="col" className="px-3 py-2.5 font-medium">{t("financeHistory.history.columns.actual")}</th>
                <th scope="col" className="px-3 py-2.5 font-medium">{t("financeHistory.history.columns.result")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const figures = actualFigures(row, fmt, t);
                const explanation = explanationText(budgetHistoryExplanation(row, view.asOfDay), fmt, t);
                return (
                  <tr key={row.budgetId} className="border-t border-border align-top" data-finance-history-row={row.budgetId}>
                    <th scope="row" className="px-4 py-3 text-left font-normal">
                      <span className="flex flex-col gap-0.5">
                        <span className="font-medium text-foreground">
                          {row.previousAmountCents
                            ? t("financeHistory.history.rowTitle", {
                                area: row.areaName,
                                from: fmt.money(row.previousAmountCents),
                                to: fmt.money(row.amountCents),
                              })
                            : t("financeHistory.history.rowTitleNew", { area: row.areaName, to: fmt.money(row.amountCents) })}
                        </span>
                        <span className="text-xs text-muted-foreground">{metaText(row, fmt, t)}</span>
                      </span>
                    </th>
                    <td className="px-3 py-3 text-(length:--text-compact) leading-snug text-foreground" data-finance-history-expected="">
                      {expectedText(row, fmt, t)}
                    </td>
                    <td className="px-3 py-3 text-(length:--text-compact) leading-snug" data-finance-history-actual="">
                      <span className="flex flex-col gap-0.5">
                        {figures ? <span className="text-foreground">{figures}</span> : null}
                        {explanation ? <span className="text-muted-foreground">{explanation}</span> : null}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <FinancePill tone={REQUEST_RESULT_TONE[row.result]} data-finance-history-result={row.result}>
                        {t(`financeBudget.results.${row.result}`)}
                      </FinancePill>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeHistory.history.note")}</p>
    </section>
  );
}
