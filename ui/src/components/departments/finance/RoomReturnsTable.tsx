import { useId } from "react";
import { ChevronRight, Clock } from "lucide-react";
import {
  BUSINESS_AREA_CHANNELS,
  formatDayRange,
  formatRatio,
  type BusinessFinanceAccess,
  type BusinessReturnsView,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { decisionDetailPath } from "../decisions/decision-list-model";
import { FinancePill, ToneBox } from "./FinanceBits";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";
import { financeTabPath, financeToneIconColor, financeVisibleTabs } from "./finance-model";
import { VerdictPill } from "./MoneyTabBits";
import {
  STOP_CARD_COOLDOWN_DAYS,
  VERDICT_TONE,
  returnRowAdvice,
  returnRowDecision,
  returnRowNote,
  returnRowRatio,
  roomLateSources,
} from "./money-tabs-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;
type ReturnRow = BusinessReturnsView["rows"][number];

function channelLabel(channel: string, t: Translate): string {
  return (BUSINESS_AREA_CHANNELS as readonly string[]).includes(channel) ? t(`financeBudget.channels.${channel}`) : channel;
}

/**
 * "Örnek uygulama A · Apple Ads", "Kampanya · Örnek uygulama A ve Örnek uygulama B". Review 2 #17 (decision 6): a
 * product the viewer may not read (`products[].name` null, or not listed) reads "görme iznin olmayan bir ürün", as on
 * Getiri and Bütçe; "bütün ürünler" stays for a row that names no product.
 */
export function returnRowProductText(row: Pick<ReturnRow, "projectIds">, products: BusinessReturnsView["products"], t: Translate): string {
  if (row.projectIds.length === 0) return t("financeTabs.room.returns.allProducts");
  const names: string[] = [];
  let hidden = 0;
  for (const id of row.projectIds) {
    const name = products.find((product) => product.projectId === id)?.name ?? null;
    if (name) names.push(name);
    else hidden += 1;
  }
  if (hidden === 1) names.push(t("financeBudget.table.productHidden"));
  else if (hidden > 1) names.push(t("financeTabs.room.returns.productsHidden", { count: hidden }));
  return names.join(t("financeTabs.room.returns.and"));
}

function rowSubline(row: ReturnRow, products: BusinessReturnsView["products"], t: Translate): string {
  const productText = returnRowProductText(row, products, t);
  if (row.kind === "paperclip_campaign") return [t("financeTabs.room.returns.paperclipCampaign"), productText].join(" · ");
  return [productText, channelLabel(row.channel, t)].join(" · ");
}

function ratioNote(row: ReturnRow, verdictDays: number, fmt: FinanceFormat, t: Translate): string {
  const note = returnRowNote(row, verdictDays);
  switch (note.key) {
    case "totalMethod":
      return t("financeTabs.room.returns.note.totalMethod");
    case "revenue":
      return t("financeTabs.room.returns.note.revenue", { amount: fmt.money(note.cents) });
    case "age":
      return note.d7
        ? t("financeTabs.room.returns.note.ageWith7", { count: note.days, ratio: formatRatio(note.d7, { locale: fmt.locale }) })
        : t("financeTabs.room.returns.note.age", { count: note.days });
    case "payback":
      return t("financeTabs.room.returns.note.payback", { day: note.day });
    case "noPayback":
      return t("financeTabs.room.returns.note.noPayback", { days: note.days });
  }
}

function AdviceCell({ row, fmt, stopCards }: { row: ReturnRow; fmt: FinanceFormat; stopCards: boolean }) {
  const { t } = useForkTranslation();
  // Review 2 #18 and decision C: the row's kind and the stop-card switch word the advice; a "Devam et" names its end.
  const advice = returnRowAdvice(row, { stopCards });
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5" data-finance-advice={advice.key}>
      <FinancePill tone={advice.tone}>{t(`financeTabs.room.returns.advice.${advice.key}`)}</FinancePill>
      {advice.note === "openCard" && advice.interactionId ? (
        <Link
          to={decisionDetailPath({ subjectKind: "interaction", subjectId: advice.interactionId })}
          className="text-xs font-medium text-foreground underline underline-offset-4"
        >
          {t("financeTabs.room.returns.adviceNote.openCard")}
        </Link>
      ) : advice.note === "verdictOn" && advice.verdictFrom ? (
        <span className="text-xs text-muted-foreground">{t("financeTabs.room.returns.adviceNote.verdictOn", { day: fmt.day(advice.verdictFrom) })}</span>
      ) : advice.note === "keptUntil" && advice.keptUntil ? (
        <span className="text-xs text-muted-foreground">{t("financeTabs.room.returns.adviceNote.keptUntil", { day: fmt.day(advice.keptUntil) })}</span>
      ) : advice.note === "cooldown" ? (
        <span className="text-xs text-muted-foreground">{t("financeTabs.room.returns.adviceNote.cooldown", { count: STOP_CARD_COOLDOWN_DAYS })}</span>
      ) : advice.note ? (
        <span className="text-xs text-muted-foreground">{t(`financeTabs.room.returns.adviceNote.${advice.note}`)}</span>
      ) : null}
    </span>
  );
}

function ReturnRowView({ row, returns, fmt, stopCards }: { row: ReturnRow; returns: BusinessReturnsView; fmt: FinanceFormat; stopCards: boolean }) {
  const { t } = useForkTranslation();
  const ratio = returnRowRatio(row);
  const stopped = returnRowDecision(row) === "stopped";
  return (
    <tr data-finance-return-row={row.id} data-finance-return-kind={row.kind} className="border-t border-border align-top">
      <td className="px-4 py-2.5">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-1.5">
            {row.kind === "paperclip_campaign" ? (
              <Link to={`/roadmap/${encodeURIComponent(row.id)}?tab=money`} className="font-medium text-foreground underline-offset-4 hover:underline">
                {row.name}
              </Link>
            ) : (
              <span className="font-medium text-foreground">{row.name}</span>
            )}
            {row.brandSearch ? (
              <FinancePill tone="warn" title={t("financeTabs.room.returns.brandSearchHint")}>
                {t("financeTabs.room.returns.brandSearch")}
              </FinancePill>
            ) : null}
          </span>
          <span className="text-xs text-muted-foreground">{rowSubline(row, returns.products, t)}</span>
        </span>
      </td>
      <td className="px-3 py-2.5 text-right">
        <span className="flex flex-col items-end gap-0.5">
          <span className="tabular-nums text-foreground">{fmt.money(row.monthSpendCents)}</span>
          {/* Decision 9 of the phase-3 integration: the amount is the campaign's whole cost (manual, agent and linked ad
              spend, §4.9), as on Getiri, no longer "hazırlık". */}
          {row.kind === "paperclip_campaign" ? (
            <span className="text-xs text-muted-foreground" data-finance-return-cost-note="">
              {t("financeTabs.room.returns.campaignCost")}
            </span>
          ) : null}
        </span>
      </td>
      <td className="px-3 py-2.5">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span
            className="font-semibold tabular-nums text-foreground"
            style={ratio.value !== null && row.verdict !== "early" ? { color: financeToneIconColor(VERDICT_TONE[row.verdict]) } : undefined}
          >
            {formatRatio(ratio.value, { locale: fmt.locale })}
          </span>
          <span className="text-xs text-muted-foreground">{ratioNote(row, returns.rule.verdictDays, fmt, t)}</span>
        </span>
      </td>
      <td className="px-3 py-2.5">
        <span className="flex flex-col items-start gap-1">
          <VerdictPill verdict={row.verdict} />
          {stopped ? <FinancePill tone="neutral">{t("financeTabs.room.returns.stoppedMark")}</FinancePill> : null}
        </span>
      </td>
      <td className="px-4 py-2.5">
        <AdviceCell row={row} fmt={fmt} stopCards={stopCards} />
      </td>
    </tr>
  );
}

/**
 * Fork (finance, phase 2): "Yayında olanlar: kârlı mı?" of the marketing room's "Para" tab (doc §4.4–§4.6, §4.9, §10.4,
 * §11.1, draft FinansPazarlama), from `GET /returns`: every row in the server's order (open decision first, ads by
 * spend, then the rest, §11.4 #37), its spend, its 60-day value (a Paperclip campaign's revenue ÷ cost, a row without
 * ads its product's total ratio marked "Tahmini"), the verdict and the "Öneri" worded from the verdict and the stop card
 * only. Late or failing sources say that their campaigns' verdicts use the last data that came.
 */
export function RoomReturnsTable({
  returns,
  access,
  monthQuery = "",
}: {
  returns: BusinessReturnsView;
  access: BusinessFinanceAccess;
  /** `?month=` of a month other than the current one, so "Getiri'de aç" opens the same month. */
  monthQuery?: string;
}) {
  const { t } = useForkTranslation();
  const fmt = useFinanceFormat();
  const titleId = useId();
  const returnsPath = financeVisibleTabs(access).includes("returns") ? financeTabPath("returns") : null;
  const late = roomLateSources(returns);
  const counts = returns.summary.verdictCounts;
  const daysHeader = t("financeTabs.room.returns.ratioHeader", { days: returns.rule.verdictDays });

  return (
    <section aria-labelledby={titleId} data-finance-block="room-returns" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={titleId} className="text-base font-semibold text-foreground">
            {t("financeTabs.room.returns.title")}
          </h2>
          <span className="text-(length:--text-compact) text-muted-foreground">
            {t("financeTabs.room.returns.target", {
              days: returns.rule.verdictDays,
              ratio: formatRatio(returns.rule.profitableMin, { locale: fmt.locale }),
            })}
          </span>
        </div>
        {returnsPath ? (
          <Button asChild variant="outline" size="sm">
            <Link to={`${returnsPath}${monthQuery}`}>
              {t("financeTabs.room.returns.openReturns")}
              <ChevronRight aria-hidden="true" />
            </Link>
          </Button>
        ) : null}
      </div>
      {returns.rows.length === 0 ? (
        <p className="rounded-xl border border-border bg-card px-4 py-5 text-sm text-muted-foreground" data-finance-room-no-rows="">
          {t("financeTabs.room.returns.empty", { month: fmt.month(returns.month) })}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-180 border-collapse text-sm">
            <thead>
              <tr className="bg-muted/50 text-left text-xs text-muted-foreground">
                <th scope="col" className="px-4 py-2 font-medium">{t("financeTabs.room.returns.name")}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t("financeTabs.room.returns.spend")}</th>
                <th scope="col" className="px-3 py-2 font-medium">{daysHeader}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t("financeTabs.room.returns.verdict")}</th>
                <th scope="col" className="px-4 py-2 font-medium">{t("financeTabs.room.returns.advice.header")}</th>
              </tr>
            </thead>
            <tbody>
              {returns.rows.map((row) => (
                <ReturnRowView key={`${row.kind}:${row.id}`} row={row} returns={returns} fmt={fmt} stopCards={access.can.openStopCard} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <span className="text-(length:--text-compact) leading-relaxed text-muted-foreground" data-finance-room-returns-summary="">
        {[
          t("financeTabs.room.returns.summarySpend", { month: fmt.month(returns.month), amount: fmt.money(returns.summary.adSpendCents) }),
          returns.summary.adReturn30 !== null
            ? t("financeTabs.room.returns.summaryReturn", { ratio: formatRatio(returns.summary.adReturn30, { locale: fmt.locale }) })
            : t("financeTabs.room.returns.summaryReturnNone"),
          t("financeTabs.room.returns.summaryVerdicts", {
            profitable: counts.profitable,
            borderline: counts.borderline,
            losing: counts.losing,
            early: counts.early,
          }),
        ].join(" · ")}
      </span>
      {late.map((source) => (
        <ToneBox key={source.sourceId} tone="warn" role="status" data-finance-room-late={source.sourceId} className="flex items-start gap-2 px-3 py-2.5">
          <Clock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <span className="text-(length:--text-compact) leading-relaxed text-foreground">
            {source.noData
              ? t("financeTabs.room.returns.sourceNoData", { source: source.name })
              : source.status === "error"
                ? t("financeTabs.room.returns.sourceError", { source: source.name })
                : source.missing
                  ? t("financeTabs.room.returns.sourceLate", { source: source.name, days: formatDayRange(source.missing.from, source.missing.to, fmt.locale) })
                  : t("financeTabs.room.returns.sourceLateNoDays", { source: source.name })}
          </span>
        </ToneBox>
      ))}
    </section>
  );
}
