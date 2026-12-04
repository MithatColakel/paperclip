import { useId } from "react";
import { BarChart3 } from "lucide-react";
import type { BusinessFinanceAccess, BusinessReturnsView } from "@paperclipai/shared";
import { EmptyState } from "../../EmptyState";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { financeToneStyle } from "./finance-model";
import { ForecastReturnsCell } from "./ForecastBits";
import { useOverviewFormat, type OverviewFormat } from "./overview-format";
import { BrandSearchMark, DecisionStatePill, ReturnsVerdictPill, verdictWaitText } from "./ReturnsBits";
import {
  ratioBarWidth,
  ratioTone,
  returnsChannelKey,
  rowAdvice,
  rowDecision,
  rowRule,
  verdictWait,
  type ReturnsAdvice,
  type ReturnsDecision,
  type ReturnsRow,
} from "./returns-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** "Örnek uygulama A", "2 ürün" or "Bütün ürünler"; a product the viewer may not read is named as such. */
export function returnsProductLabel(
  row: Pick<ReturnsRow, "projectIds">,
  products: BusinessReturnsView["products"],
  t: Translate,
): string {
  if (row.projectIds.length === 0) return t("financeReturns.product.all");
  if (row.projectIds.length > 1) return t("financeReturns.product.several", { count: row.projectIds.length });
  const product = products.find((entry) => entry.projectId === row.projectIds[0]);
  return product?.name ?? t("financeReturns.product.hidden");
}

/** "Örnek uygulama A · Apple Ads", "2 ürün · Paperclip kampanyası (reklamsız)". */
export function returnsRowSub(row: ReturnsRow, products: BusinessReturnsView["products"], t: Translate): string {
  const channel =
    row.kind === "paperclip_campaign" ? t("financeReturns.channel.paperclip") : t(`financeReturns.channels.${returnsChannelKey(row.channel)}`);
  return `${returnsProductLabel(row, products, t)} · ${channel}`;
}

/** "23 günde geri dönüyor", "60 günde dönmüyor", "9 gündür yayında", "1. günde geri döndü". */
export function paybackText(row: ReturnsRow, t: Translate): string {
  if (row.kind === "non_ad") return "—";
  if (row.kind === "paperclip_campaign") {
    return row.payback.day !== null ? t("financeReturns.payback.campaignDay", { day: row.payback.day }) : t("financeReturns.payback.campaignNotYet");
  }
  if (row.payback.day !== null) return t("financeReturns.payback.day", { count: row.payback.day });
  if (row.ratios.d60 !== null) return t("financeReturns.payback.notBack");
  if (row.verdict === "early" && row.ageDays > 0) return t("financeReturns.payback.live", { count: row.ageDays });
  return "—";
}

/**
 * The "Öneri" label and its note in the words of the verdict rule. After "Devam et" the note names the day the wait
 * ends (decision C), when the row's decision carries it.
 */
export function adviceTexts(
  advice: ReturnsAdvice,
  row: ReturnsRow,
  view: Pick<BusinessReturnsView, "rule" | "asOfDay">,
  fmt: OverviewFormat,
  t: Translate,
  decision: ReturnsDecision | null = null,
): { label: string; note: string } {
  if (advice === "wait") {
    const wait = verdictWait(row, view.rule, view.asOfDay);
    return { label: t("financeReturns.advice.wait.label"), note: wait ? verdictWaitText(wait, fmt, t) : "" };
  }
  if (advice === "kept" && decision?.kind === "kept" && decision.until) {
    return { label: t("financeReturns.advice.kept.label"), note: t("financeReturns.advice.kept.noteUntil", { day: fmt.day(decision.until) }) };
  }
  return { label: t(`financeReturns.advice.${advice}.label`), note: t(`financeReturns.advice.${advice}.note`) };
}

function RatioSteps({
  row,
  view,
  fmt,
  areaTargets,
}: {
  row: ReturnsRow;
  view: BusinessReturnsView;
  fmt: OverviewFormat;
  areaTargets: ReadonlyMap<string, string> | null;
}) {
  const { t } = useForkTranslation();
  // Review 2 #16: the bars' colours use the row's area's own target, as its verdict did.
  const rule = rowRule(row, view.rule, areaTargets);
  if (row.kind === "paperclip_campaign") {
    return <span className="text-(length:--text-compact) font-medium text-foreground">{t("financeReturns.table.flat", { ratio: fmt.ratio(row.flatRatio ?? null) })}</span>;
  }
  if (row.kind === "non_ad") {
    return (
      <span className="flex flex-col gap-0.5">
        <span className="text-(length:--text-compact) font-medium tabular-nums text-foreground">{fmt.ratio(row.flatRatio ?? null)}</span>
        <span className="text-xs text-muted-foreground">{t("financeReturns.table.totalMethod")}</span>
      </span>
    );
  }
  const steps = [
    { key: "d7", days: 7, ratio: row.ratios.d7 },
    { key: "d30", days: 30, ratio: row.ratios.d30 },
    { key: "d60", days: 60, ratio: row.ratios.d60 },
  ];
  return (
    <span className="flex items-end gap-1.5" data-finance-ratio-steps="">
      {steps.map((step) => {
        const tone = ratioTone(step.ratio, rule);
        return (
          <span key={step.key} className="flex min-w-0 flex-1 flex-col gap-1" data-finance-ratio={step.key} data-finance-ratio-tone={tone}>
            <span className="sr-only">{t("financeReturns.table.ratioAge", { days: step.days })} </span>
            <span className={cn("text-(length:--text-compact) tabular-nums", tone === "ok" ? "font-semibold text-foreground" : "font-medium text-foreground")}>
              {fmt.ratio(step.ratio)}
            </span>
            <span aria-hidden="true" className="block h-1 rounded-full bg-muted">
              <span
                className={cn("block h-1 rounded-full", tone === "neutral" ? "bg-muted-foreground" : "status-fill")}
                style={{ width: `${ratioBarWidth(step.ratio)}%`, ...(tone === "neutral" ? {} : financeToneStyle(tone)) }}
              />
            </span>
          </span>
        );
      })}
    </span>
  );
}

function SubscribersCell({ row, fmt }: { row: ReturnsRow; fmt: OverviewFormat }) {
  const { t } = useForkTranslation();
  if (row.kind === "paperclip_campaign") {
    return (
      <span className="flex flex-col gap-0.5">
        <span className="tabular-nums text-foreground">{t("financeReturns.table.revenue", { amount: fmt.money(row.revenueCents ?? null) })}</span>
        <span className="text-xs text-muted-foreground">{t("financeReturns.table.fromScreens")}</span>
      </span>
    );
  }
  if (row.kind === "non_ad") {
    return (
      <span className="flex flex-col gap-0.5">
        <span className="text-foreground">—</span>
        <span className="text-xs text-muted-foreground">{t("financeReturns.table.notOneByOne")}</span>
      </span>
    );
  }
  return (
    <span className="flex flex-col gap-0.5">
      <span className="tabular-nums text-foreground">{row.paidSubscribers === null ? "—" : fmt.count(row.paidSubscribers)}</span>
      <span className="text-xs text-muted-foreground">
        {row.verdict === "early"
          ? t("financeReturns.table.tooEarly")
          : row.costPerSubscriberCents !== null
            ? t("financeReturns.table.perSubscriber", { amount: fmt.money(row.costPerSubscriberCents, 2) })
            : ""}
      </span>
    </span>
  );
}

/**
 * Fork (finance, phase 2): "Kampanya kampanya: harcadığını geri getiriyor mu?" (draft FinansGetiri, doc §11.1). One row
 * per ad campaign, Paperclip campaign and non-ad area in the server's order (an open decision first, ads by spend, then
 * the rest; §11.4 #37): the month's spend, paid subscribers with the cost of one, the 7, 30 and 60-day returns of each
 * spent dollar as bars full at 1,00 $, the payback day, the verdict with a stop card's state, and the advice of the
 * verdict rule (an early row says when its verdict comes: "hüküm 52 gün sonra", counted to day 60). Picking a row opens
 * it in the campaign panel, a sheet from the right (fork, owner 2026-12-03). Fork (finance) plan 2026-12-04 Faz 3: an ad
 * row with a 1-year forecast shows it in "1 yıl (tahmini)" beside the verdict (expected ROAS, the model's decision and the
 * chance of breaking even); the 60-day verdict and the advice do not change (K6).
 */
export function ReturnsTable({
  view,
  rows,
  selectedId,
  onSelect,
  access,
  areaTargets = null,
  areaTargetsFailed = false,
}: {
  view: BusinessReturnsView;
  /** The rows of the chosen product. */
  rows: readonly ReturnsRow[];
  selectedId: string | null;
  onSelect: (rowId: string) => void;
  /** Review 2 #18: whether stop cards are on words a losing ad campaign's advice; unknown reads as on. */
  access?: Pick<BusinessFinanceAccess, "can">;
  /** Review 2 #16: each area's own target (`areaTargetMap` of `GET /areas`); null while unknown (the company's rule). */
  areaTargets?: ReadonlyMap<string, string> | null;
  /** `GET /areas` failed: the bars use the company's target, and the table says so. */
  areaTargetsFailed?: boolean;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const head = "px-3 py-2.5 font-medium";
  const now = new Date();
  const adviceOptions = { now, stopCards: access?.can.openStopCard };

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2" data-finance-returns-table="">
      <h2 id={titleId} className="text-base font-semibold text-foreground">
        {t("financeReturns.table.title")}
      </h2>
      <span className="text-(length:--text-compact) text-muted-foreground">{t("financeReturns.table.sub")}</span>
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border" data-finance-returns-empty="">
          <EmptyState icon={BarChart3} title={t("financeReturns.table.emptyTitle")} message={t("financeReturns.table.emptyText")} />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-280 border-collapse text-sm">
            <thead>
              <tr className="bg-muted/50 text-left text-xs font-medium text-muted-foreground">
                <th scope="col" className="px-4 py-2.5 font-medium">{t("financeReturns.table.campaign")}</th>
                <th scope="col" className={cn(head, "text-right")}>{t("financeReturns.table.spend", { month: fmt.monthName(view.month) })}</th>
                <th scope="col" className={head}>{t("financeReturns.table.subscribers")}</th>
                <th scope="col" className={head}>
                  <span className="flex flex-col">
                    <span>{t("financeReturns.table.ratios")}</span>
                    <span className="font-normal">{t("financeReturns.table.ratioAges")}</span>
                  </span>
                </th>
                <th scope="col" className={head}>{t("financeReturns.table.payback")}</th>
                <th scope="col" className={head}>{t("financeReturns.table.verdict")}</th>
                {/* Fork (finance) plan 2026-12-04 Faz 3: the model's 1-year view, beside the 60-day verdict (K6). */}
                <th scope="col" className={head} data-finance-forecast-head="">{t("financeForecast.column.title")}</th>
                <th scope="col" className={head}>{t("financeReturns.table.advice")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const active = row.id === selectedId;
                const decision = rowDecision(row, now);
                const adviceKey = rowAdvice(row, adviceOptions);
                const advice = adviceTexts(adviceKey, row, view, fmt, t, decision);
                return (
                  <tr key={row.id} className={cn("border-t border-border align-top", active && "bg-muted/60")} data-finance-returns-row={row.id} data-kind={row.kind}>
                    <th scope="row" className="px-4 py-2 text-left font-normal">
                      <button
                        type="button"
                        aria-pressed={active}
                        aria-label={t("financeReturns.table.select", { name: row.name })}
                        onClick={() => onSelect(row.id)}
                        className="flex min-h-11 min-w-52 items-center gap-2.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span aria-hidden="true" className={cn("h-9 w-1 shrink-0 rounded-full", active ? "bg-foreground" : "bg-transparent")} />
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className={cn("text-sm text-foreground", active ? "font-semibold" : "font-medium")}>{row.name}</span>
                          <span className="text-xs text-muted-foreground">{returnsRowSub(row, view.products, t)}</span>
                          {row.brandSearch ? <BrandSearchMark /> : null}
                        </span>
                      </button>
                    </th>
                    <td className="px-3 py-3 text-right font-medium tabular-nums text-foreground" data-finance-spend="">
                      {row.kind === "paperclip_campaign" ? (
                        // Review 2 #11: a Paperclip campaign's amount is its cost to date (§6.4), never the month's spend.
                        <span className="flex flex-col items-end gap-0.5">
                          <span>{fmt.money(row.monthSpendCents)}</span>
                          <span className="text-xs font-normal text-muted-foreground">{t("financeReturns.table.campaignCost")}</span>
                        </span>
                      ) : row.kind === "ad_campaign" && row.monthInstalls != null ? (
                        // Fork (finance, owner 2026-12-04 "kurulum maliyetine göre"): the month's installs and the CPI.
                        <span className="flex flex-col items-end gap-0.5">
                          <span>{fmt.money(row.monthSpendCents)}</span>
                          <span className="text-xs font-normal text-muted-foreground" data-finance-installs="">
                            {t("financeReturns.table.installs", { count: row.monthInstalls, installs: fmt.count(row.monthInstalls) })}
                          </span>
                          {row.costPerInstallCents != null ? (
                            <span className="text-xs font-normal text-muted-foreground" data-finance-cpi="">
                              {t("financeReturns.table.perInstall", { amount: fmt.money(row.costPerInstallCents, 2) })}
                            </span>
                          ) : null}
                        </span>
                      ) : (
                        fmt.money(row.monthSpendCents)
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <SubscribersCell row={row} fmt={fmt} />
                    </td>
                    <td className="min-w-48 px-3 py-3">
                      <RatioSteps row={row} view={view} fmt={fmt} areaTargets={areaTargets} />
                    </td>
                    <td className="px-3 py-3 text-(length:--text-compact) text-foreground" data-finance-payback="">
                      {paybackText(row, t)}
                    </td>
                    <td className="px-3 py-3">
                      <span className="flex flex-col items-start gap-1.5">
                        <ReturnsVerdictPill verdict={row.verdict} />
                        {decision ? <DecisionStatePill decision={decision} /> : null}
                        {row.estimated ? <span className="text-xs text-muted-foreground">{t("financeReturns.table.estimated")}</span> : null}
                      </span>
                    </td>
                    <td className="px-3 py-3" data-finance-forecast-column="">
                      <ForecastReturnsCell forecast={row.kind === "ad_campaign" ? row.forecast : null} fmt={fmt} />
                    </td>
                    <td className="px-3 py-3" data-finance-advice={adviceKey}>
                      <span className="flex flex-col gap-0.5">
                        <span className="text-(length:--text-compact) font-semibold text-foreground">{advice.label}</span>
                        {advice.note ? <span className="text-xs text-muted-foreground">{advice.note}</span> : null}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">
        {t("financeReturns.table.footnote", { line: fmt.ratio("1.0000") })}
      </p>
      {rows.some((row) => row.kind === "ad_campaign" && row.forecast) ? (
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-forecast-note="">
          {t("financeForecast.column.note")}
        </p>
      ) : null}
      {areaTargetsFailed ? (
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-area-targets-failed="">
          {t("financeReturns.table.areaTargetsFailed", { ratio: fmt.ratio(view.rule.profitableMin) })}
        </p>
      ) : null}
    </section>
  );
}
