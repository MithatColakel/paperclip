import { useId, type ReactNode } from "react";
import { Check } from "lucide-react";
import {
  businessAddMonths,
  businessMonthOfDay,
  compareCents,
  formatDayRange,
  formatMoneyCents,
  formatMonthName,
  type BusinessLedgerEntryView,
  type BusinessLedgerDirection,
  type BusinessMonth,
  type BusinessMonthClose,
  type BusinessSourceView,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { ErrorNote, ToneBox } from "./FinanceBits";
import {
  joinMissing,
  laterAdjustmentsEffect,
  monthCloseMissing,
  monthCloseProgress,
  monthCloseSummaryEmpty,
  monthCloseWaitsForPrevious,
  orderedMonthCloseDiff,
  readMonthCloseSummary,
  summaryVerdictCounts,
  type MonthCloseMissing,
  type MonthCloseStage,
} from "./close-model";
import { entriesFilterHref } from "./entries-model";
import { entryAmountClass, entryAmountText, entryLineText, entrySourceText } from "./entries-text";
import { financeErrorText } from "./finance-errors";
import { useFinanceFormat } from "./finance-format";
import { financeClosePath, financeHueStyle, financeTabPath, financeToneIconColor, financeToneStyle } from "./finance-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** "{Ay YYYY} kapanışı" with "{Ay YYYY} · kapanmadı · 2/4 kontrol tamam" and the four progress segments. */
export function MonthCloseHeading({ close }: { close: BusinessMonthClose }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const progress = monthCloseProgress(close.checklist);
  const closed = close.state === "closed";
  const label = fmt.month(close.month);
  return (
    <div data-finance-close-heading="" className="flex flex-col gap-1.5">
      <h2 className="text-lg font-semibold leading-snug text-foreground">{t("financeClose.title", { month: label })}</h2>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p role="status" data-finance-close-status={close.state} className="text-sm leading-relaxed text-muted-foreground">
          {label} ·{" "}
          <span className="font-semibold" style={{ color: financeToneIconColor(closed ? "ok" : "warn") }}>
            {closed ? t("financeClose.status.closed") : t("financeClose.status.open")}
          </span>{" "}
          · {t("financeClose.status.progress", { done: progress.done, total: progress.total })}
        </p>
        <span aria-hidden="true" className="inline-flex gap-1">
          {Array.from({ length: progress.total }, (_, index) =>
            index < progress.done ? (
              <span key={index} className="status-fill h-1.5 w-6 rounded-full" style={financeHueStyle("--status-task-icon-done")} />
            ) : (
              <span key={index} className="h-1.5 w-6 rounded-full bg-border" />
            ),
          )}
        </span>
      </div>
    </div>
  );
}

/** "Tahmini ile kesin arasındaki fark": each line's estimate, its final figure once its source reported, and the change. */
export function MonthCloseDiff({ diff }: { diff: BusinessMonthClose["diff"] }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const rows = orderedMonthCloseDiff(diff);
  const signed = (cents: string) => formatMoneyCents(cents, { locale: fmt.locale, sign: "always" });
  return (
    <section aria-labelledby={titleId} data-finance-close-diff="" className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeClose.diff.title")}
        </h2>
        <span className="text-(length:--text-compact) text-muted-foreground">{t("financeClose.diff.subtitle")}</span>
      </div>
      {rows.length === 0 ? (
        <p className="border-t border-border px-5 py-3 text-sm text-muted-foreground">{t("financeClose.diff.empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 border-collapse text-sm">
            <thead>
              <tr className="bg-muted/40 text-xs text-muted-foreground">
                <th scope="col" className="px-5 py-2.5 text-left font-medium">
                  {t("financeClose.diff.columns.line")}
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">
                  {t("financeClose.diff.columns.estimated")}
                </th>
                <th scope="col" className="px-3 py-2.5 text-right font-medium">
                  {t("financeClose.diff.columns.final")}
                </th>
                <th scope="col" className="px-5 py-2.5 text-right font-medium">
                  {t("financeClose.diff.columns.difference")}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const profit = row.line === "profit";
                const loss = compareCents(row.finalCents ?? row.estimatedCents, "0") < 0;
                return (
                  <tr
                    key={row.line}
                    data-finance-close-diff-line={row.line}
                    className={profit ? "status-chip border-t font-semibold" : "border-t border-border"}
                    style={profit ? financeToneStyle(loss ? "danger" : "ok") : undefined}
                  >
                    <th scope="row" className={profit ? "px-5 py-3 text-left font-semibold" : "px-5 py-3 text-left font-normal"}>
                      {t(`financeClose.diff.lines.${row.line}`)}
                    </th>
                    <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{fmt.money(row.estimatedCents)}</td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums">
                      {row.finalCents === null ? <span className="font-normal text-muted-foreground">{t("financeClose.diff.pending")}</span> : fmt.money(row.finalCents)}
                    </td>
                    <td className="px-5 py-3 text-right font-medium tabular-nums">{row.diffCents === null ? "—" : signed(row.diffCents)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="border-t border-border bg-muted/40 px-5 py-3 text-(length:--text-compact) leading-relaxed text-muted-foreground">
        {t("financeClose.diff.note")}
      </p>
    </section>
  );
}

function missingText(item: MonthCloseMissing, t: Translate): string {
  if (item.kind === "source") return t("financeClose.bar.missing.source", { count: item.days, name: item.name });
  if (item.kind === "invoice") return t("financeClose.bar.missing.invoice", { vendor: item.vendor });
  if (item.kind === "storeReport") return t("financeClose.bar.missing.storeReport", { name: item.name });
  return t("financeClose.bar.missing.inAppAds");
}

/**
 * The close bar: running, not ready (what is left, or the previous month's close), ready ("Ayı kapat"), or closed
 * (the final figures, who closed it, "Yeniden aç" unless the next month is closed, and a closed month's corrections).
 */
export function MonthCloseBar({
  close,
  stage,
  timeZone,
  nextState,
  onClose,
  onReopen,
  onAdjust,
}: {
  close: BusinessMonthClose;
  stage: MonthCloseStage;
  timeZone: string;
  /** The next month's close state, from the server's `reopenBlocker` (`monthCloseNextState`). */
  nextState: BusinessMonthClose["state"];
  onClose: () => void;
  onReopen: () => void;
  onAdjust: (direction: BusinessLedgerDirection) => void;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const name = formatMonthName(close.month, fmt.locale);
  const label = fmt.month(close.month);
  const next = businessAddMonths(close.month, 1);
  const previous = businessAddMonths(close.month, -1);

  if (stage === "closed") {
    const by = close.closedByName && close.closedAt
      ? t("financeClose.bar.closedBy", { name: close.closedByName, when: fmt.when(close.closedAt, timeZone) })
      : close.closedAt
        ? t("financeClose.bar.closedAt", { when: fmt.when(close.closedAt, timeZone) })
        : null;
    return (
      <ToneBox tone="ok" role="status" aria-label={t("financeClose.bar.closedLabel")} data-finance-close-bar="closed" className="flex flex-col gap-4 px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
          <div className="flex min-w-0 flex-1 basis-96 items-start gap-3">
            <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0" style={{ color: financeToneIconColor("ok") }} />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-semibold">{t("financeClose.bar.closedTitle", { month: label })}</span>
              <span className="text-(length:--text-compact) leading-relaxed text-foreground">
                {nextState === "open"
                  ? t("financeClose.bar.closedText", { next: formatMonthName(next, fmt.locale), month: name })
                  : t("financeClose.bar.closedTextLater", { month: name })}
              </span>
              {by ? <span className="text-xs text-muted-foreground">{by}</span> : null}
            </div>
          </div>
          <Button type="button" variant="outline" disabled={nextState === "closed"} onClick={onReopen} data-finance-close-reopen="">
            {t("financeClose.bar.reopen")}
          </Button>
        </div>
        {nextState === "closed" ? (
          <p data-finance-close-reopen-blocked="" className="text-(length:--text-compact) leading-relaxed text-foreground">
            {t("financeClose.bar.reopenBlocked", { next: fmt.month(next) })}{" "}
            <Link to={financeClosePath(next)} className="font-medium underline underline-offset-4">
              {t("financeClose.links.open", { month: fmt.month(next) })}
            </Link>
          </p>
        ) : null}
        <div data-finance-close-adjust="" className="flex flex-col gap-2 border-t border-border pt-3">
          <span className="text-sm font-medium text-foreground">{t("financeClose.bar.adjustTitle")}</span>
          <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeClose.bar.adjustText")}</span>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => onAdjust("expense")}>
              {t("financeClose.bar.adjustExpense")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => onAdjust("income")}>
              {t("financeClose.bar.adjustIncome")}
            </Button>
          </div>
        </div>
      </ToneBox>
    );
  }

  const missing = monthCloseMissing(close.checklist);
  let title: string;
  let text: ReactNode;
  if (stage === "running") {
    title = t("financeClose.bar.runningTitle", { month: name });
    text = t("financeClose.bar.runningText");
  } else if (stage === "ready") {
    title = t("financeClose.bar.readyTitle", { month: name });
    text = t("financeClose.bar.readyText", { month: name });
  } else {
    title = t("financeClose.bar.notReadyTitle", { month: name });
    const waitsForPrevious = monthCloseWaitsForPrevious(close);
    text = (
      <>
        {missing.length > 0
          ? t("financeClose.bar.notReadyText", { items: joinMissing(missing.map((item) => missingText(item, t)), fmt.locale) })
          : null}
        {missing.length > 0 && waitsForPrevious ? " " : null}
        {waitsForPrevious ? (
          <>
            {missing.length > 0 ? t("financeClose.bar.previousAlso") : t("financeClose.bar.previousText")}{" "}
            <Link to={financeClosePath(previous)} className="font-medium text-foreground underline underline-offset-4">
              {t("financeClose.links.open", { month: fmt.month(previous) })}
            </Link>
          </>
        ) : null}
        {missing.length === 0 && !waitsForPrevious ? t("financeClose.bar.notReadyUnknown") : null}
      </>
    );
  }
  return (
    <section
      aria-label={t("financeClose.bar.label")}
      data-finance-close-bar={stage}
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-xl border border-border bg-muted/40 px-5 py-4"
    >
      <div className="flex min-w-0 flex-1 basis-96 flex-col gap-0.5">
        <span className="text-sm font-semibold text-foreground">{title}</span>
        <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{text}</span>
        {close.reopenedAt ? (
          <span data-finance-close-reopened="" className="text-xs text-muted-foreground">
            {t("financeClose.status.reopened", { when: fmt.when(close.reopenedAt, timeZone) })}
          </span>
        ) : null}
      </div>
      <Button type="button" size="lg" disabled={stage !== "ready"} onClick={onClose} data-finance-close-submit="">
        {t("financeClose.bar.close")}
      </Button>
    </section>
  );
}

/** "Kapanıştan sonra gelen düzeltmeler": the closed month's prior-period adjustments, booked in later months. */
export function MonthCloseLater({
  entries,
  loading,
  error,
  onRetry,
  truncated,
  more,
  sourcesById,
}: {
  entries: readonly BusinessLedgerEntryView[];
  loading: boolean;
  error: unknown;
  onRetry: () => void;
  /** The days read when the range had to stop before today. */
  truncated: { from: string; to: string } | null;
  /** The server had more correction rows than one page. */
  more: boolean;
  sourcesById: ReadonlyMap<string, BusinessSourceView>;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const entriesPath = financeTabPath("entries");
  const rowHref = (entry: BusinessLedgerEntryView) =>
    entriesPath
      ? `${entriesFilterHref(entriesPath, { month: businessMonthOfDay(entry.day), kind: "corrections" })}&entry=${encodeURIComponent(entry.id)}`
      : null;
  return (
    <section aria-labelledby={titleId} data-finance-close-later="" className="flex flex-col gap-2 rounded-xl border border-border bg-card px-5 py-4">
      <h2 id={titleId} className="text-base font-semibold text-foreground">
        {t("financeClose.later.title")}
      </h2>
      {error ? (
        <div className="flex flex-wrap items-center gap-2">
          <ErrorNote>{t("financeClose.later.loadError", { reason: financeErrorText(error, t) })}</ErrorNote>
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            {t("finance.common.retry")}
          </Button>
        </div>
      ) : loading ? null : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("financeClose.later.empty")}</p>
      ) : (
        <>
          <ul className="flex flex-col">
            {entries.map((entry) => {
              const line = entryLineText(entry, t);
              const source = entrySourceText(entry, sourcesById, t);
              const amount = entryAmountText(entry, fmt);
              const href = rowHref(entry);
              return (
                <li key={entry.id} data-finance-close-later-row={entry.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border py-2.5 text-sm">
                  <span className="w-16 shrink-0 tabular-nums text-muted-foreground">{fmt.day(entry.day)}</span>
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="font-medium text-foreground">{line.main}</span>
                    <span className="text-muted-foreground"> · {source.main}</span>
                  </span>
                  <span className={`font-medium tabular-nums ${entryAmountClass(amount.tone)}`}>{amount.usd}</span>
                  {href ? (
                    <Link to={href} className="text-(length:--text-compact) font-medium text-foreground underline-offset-4 hover:underline">
                      {t("financeClose.later.open")}
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p data-finance-close-later-effect="" className="border-t border-border pt-2.5 text-sm font-medium text-foreground">
            {t("financeClose.later.effect", { amount: formatMoneyCents(laterAdjustmentsEffect(entries), { locale: fmt.locale, decimals: 2, sign: "always" }) })}
          </p>
        </>
      )}
      {!error && truncated ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {t("financeClose.later.truncated", { range: formatDayRange(truncated.from, truncated.to, fmt.locale) })}
        </p>
      ) : null}
      {!error && more && entriesPath ? (
        <Link to={entriesFilterHref(entriesPath, { kind: "corrections" })} className="self-start text-(length:--text-compact) font-medium text-foreground underline underline-offset-4">
          {t("financeClose.later.more")}
        </Link>
      ) : null}
    </section>
  );
}

/** "Aylık özet": the summary the close saved (P&L with last month's profit, marketing, verdicts, subscribers). */
export function MonthCloseSummary({ close }: { close: BusinessMonthClose }) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const summary = readMonthCloseSummary(close.summary);
  const lines: Array<{ key: string; text: string }> = [];
  if (summary.pnl) {
    const values = { income: fmt.money(summary.pnl.incomeCents), expense: fmt.money(summary.pnl.expenseCents), profit: fmt.money(summary.pnl.profitCents) };
    lines.push({
      key: "pnl",
      text: summary.pnl.previousProfitCents
        ? t("financeClose.summary.pnlPrevious", {
            ...values,
            previousMonth: formatMonthName(businessAddMonths(close.month, -1), fmt.locale),
            previousProfit: fmt.money(summary.pnl.previousProfitCents),
          })
        : t("financeClose.summary.pnl", values),
    });
  }
  if (summary.marketing) {
    const spent = fmt.money(summary.marketing.spentCents);
    const { areaCount, areasOver } = summary.marketing;
    lines.push({
      key: "marketing",
      text:
        areaCount === null || areaCount === undefined || areasOver === null || areasOver === undefined
          ? t("financeClose.summary.marketingSpent", { spent })
          : areasOver === 0
            ? t("financeClose.summary.marketingNone", { spent })
            : t("financeClose.summary.marketing", { spent, areas: fmt.count(areaCount), over: fmt.count(areasOver) }),
    });
  }
  if (summary.verdicts) {
    const counts = summaryVerdictCounts(summary.verdicts);
    lines.push({
      key: "verdicts",
      text:
        counts.length === 0
          ? t("financeClose.summary.verdictsNone")
          : t("financeClose.summary.verdicts", {
              counts: counts.map((item) => t(`financeReturns.verdictCount.${item.verdict}`, { count: item.count })).join(", "),
            }),
    });
  }
  if (summary.subscribers && summary.subscribers.start !== null && summary.subscribers.end !== null) {
    lines.push({
      key: "subscribers",
      text: t("financeClose.summary.subscribers", { start: fmt.count(summary.subscribers.start), end: fmt.count(summary.subscribers.end) }),
    });
  }
  const empty = monthCloseSummaryEmpty(summary);
  return (
    <section aria-labelledby={titleId} data-finance-close-summary="" className="flex flex-col gap-2.5 rounded-xl border border-border bg-card px-5 py-4">
      <h2 id={titleId} className="text-base font-semibold text-foreground">
        {t("financeClose.summary.title")}
      </h2>
      {lines.length > 0 ? (
        <ul className="flex flex-col">
          {lines.map((line) => (
            <li key={line.key} data-finance-close-summary-line={line.key} className="flex items-start gap-2.5 border-t border-border py-2 text-sm leading-relaxed text-foreground">
              <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-muted-foreground" />
              <span>{line.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <span className="text-(length:--text-compact) text-muted-foreground">
        {empty
          ? t("financeClose.summary.notYet")
          : close.state === "closed"
            ? t("financeClose.summary.saved")
            : t("financeClose.summary.savedOnClose")}
      </span>
    </section>
  );
}
