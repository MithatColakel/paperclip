import { useId } from "react";
import {
  compareDecimal,
  type BusinessDay,
  type BusinessFinanceSummary,
  type BusinessSubscriberCounts,
  type BusinessSubscriberMovement,
} from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { financeTabPath } from "./finance-model";
import { useOverviewFormat } from "./overview-format";

function Tile({
  tileKey,
  label,
  value,
  note,
  main = false,
}: {
  tileKey: string;
  label: string;
  value: string;
  note: string;
  main?: boolean;
}) {
  return (
    <div
      data-finance-subscribers={tileKey}
      className={cn("flex flex-col gap-1 rounded-xl border px-3.5 py-3", main ? "border-foreground/20 bg-muted/40" : "border-border bg-card")}
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xl font-semibold text-foreground tabular-nums">{value}</span>
      <span className="text-xs leading-relaxed text-muted-foreground">{note}</span>
    </div>
  );
}

/**
 * Fork (finance): "Abone hareketi" of Genel bakış (doc §4.2, Phase 0 facts; draft FinansGenel). Paying subscribers at
 * the start of the month, new ones split by ads, those Adapty counts as expired, the "Geri dönen ve diğer" line that
 * closes "ay başı + gelen − ayrılan + geri dönen ve diğer = bugün" (it can be negative), and today's count, each per
 * product. Below it the month's new-subscriber income against marketing spend (the §4.6 total ratio). `null`
 * subscribers: "veri yok".
 */
export function SubscriberMovement({
  subscribers,
  days,
  partial,
  totalPicture,
  returnsOn,
  hasRevenueData = true,
}: {
  subscribers: BusinessSubscriberMovement | null;
  days: { firstDay: BusinessDay; throughDay: BusinessDay } | null;
  partial: boolean;
  totalPicture: BusinessFinanceSummary["totalPicture"];
  /** Phase 2: the Getiri link of the paragraph shows once the returns feature ships. */
  returnsOn: boolean;
  /**
   * Fork (finance, polish after phase 1b): a revenue source delivered the month's subscription data
   * (`summaryHasRevenueData`); without it the paragraph says so instead of "kendi parasını çıkarmıyor".
   */
  hasRevenueData?: boolean;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const productNote = (pick: (row: BusinessSubscriberCounts) => number, signed = false) =>
    subscribers && subscribers.perProduct.length > 1
      ? subscribers.perProduct
          .map((row) =>
            t("financeOverview.subscribers.product", {
              name: row.name ?? t("financeOverview.subscribers.noProduct"),
              count: signed ? fmt.signedCount(pick(row)) : fmt.count(pick(row)),
            }),
          )
          .join(" · ")
      : "";
  const withProducts = (text: string, products: string) => (products ? `${text} · ${products}` : text);

  const returnsPath = financeTabPath("returns");
  const ratioSentence = (() => {
    if (totalPicture.ratio === null) {
      return t(partial ? "financeOverview.totalPicture.noSpendCurrent" : "financeOverview.totalPicture.noSpendPast", {
        newIncome: fmt.money(totalPicture.newIncomeCents),
      });
    }
    const spent = t(partial ? "financeOverview.totalPicture.spentCurrent" : "financeOverview.totalPicture.spentPast", {
      newIncome: fmt.money(totalPicture.newIncomeCents),
      spend: fmt.money(totalPicture.marketingSpendCents),
    });
    // Fork (finance, polish after phase 1b): no judgement when no revenue source delivered the month's data.
    if (!hasRevenueData) {
      return `${spent} ${t(partial ? "financeHistory.overview.noRevenueData" : "financeHistory.overview.noRevenueDataPast")}`;
    }
    const pays = compareDecimal(totalPicture.ratio, "1") >= 0;
    const verdict = t(pays ? "financeOverview.totalPicture.pays" : "financeOverview.totalPicture.notPays", {
      ratio: fmt.ratio(totalPicture.ratio),
    });
    return `${spent} ${verdict}`;
  })();

  return (
    <section
      aria-labelledby={titleId}
      data-finance-block="subscribers"
      className="flex flex-col gap-3 rounded-xl border border-border bg-card px-5 py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="text-base font-semibold text-foreground">
          {t("financeOverview.subscribers.title")}
        </h2>
        {days ? (
          <span className="text-(length:--text-compact) text-muted-foreground">
            {t("financeOverview.subscribers.period", { range: fmt.dayRange(days.firstDay, days.throughDay) })}
          </span>
        ) : null}
      </div>
      {subscribers ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <Tile
              tileKey="start"
              label={t("financeOverview.subscribers.start")}
              value={fmt.count(subscribers.start)}
              note={productNote((row) => row.start)}
            />
            <Tile
              tileKey="gained"
              label={t("financeOverview.subscribers.gained")}
              value={fmt.signedCount(subscribers.gained)}
              note={[
                t("financeOverview.subscribers.gainedNote", {
                  ad: fmt.count(subscribers.gainedByAcquisition.ad),
                  organic: fmt.count(subscribers.gainedByAcquisition.organic),
                }),
                subscribers.gainedByAcquisition.unknown !== 0
                  ? t("financeOverview.subscribers.gainedUnknown", { unknown: fmt.count(subscribers.gainedByAcquisition.unknown) })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            <Tile
              tileKey="lost"
              label={t("financeOverview.subscribers.lost")}
              value={fmt.signedCount(-subscribers.lost)}
              note={t("financeOverview.subscribers.lostNote", { percent: fmt.percent(subscribers.lostPercent) })}
            />
            <Tile
              tileKey="returning"
              label={t("financeOverview.subscribers.returning")}
              value={fmt.signedCount(subscribers.returningAndOther)}
              note={withProducts(t("financeOverview.subscribers.returningNote"), productNote((row) => row.returningAndOther, true))}
            />
            <Tile
              tileKey="end"
              main
              label={partial ? t("financeOverview.subscribers.end") : t("financeOverview.subscribers.endPast")}
              value={fmt.count(subscribers.end)}
              note={withProducts(
                t("financeOverview.subscribers.endNote", {
                  net: fmt.signedCount(subscribers.net),
                  percent: fmt.percent(subscribers.netPercent, true),
                }),
                productNote((row) => row.end),
              )}
            />
          </div>
          <span className="text-xs text-muted-foreground">
            {partial ? t("financeOverview.subscribers.formula") : t("financeOverview.subscribers.formulaPast")}
          </span>
        </>
      ) : (
        <p data-finance-subscribers="none" className="text-sm text-muted-foreground">
          {t("financeOverview.subscribers.noData")}
        </p>
      )}
      <p data-finance-total-picture="" className="text-(length:--text-compact) leading-relaxed text-foreground">
        {ratioSentence}
        {returnsOn && returnsPath ? (
          <>
            {" "}
            {t("financeOverview.totalPicture.returns")}{" "}
            <Link to={returnsPath} className="font-medium underline underline-offset-4">
              {t("financeOverview.totalPicture.openReturns")}
            </Link>
          </>
        ) : null}
      </p>
    </section>
  );
}
