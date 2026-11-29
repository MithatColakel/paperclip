import { useId } from "react";
import { ArrowRight } from "lucide-react";
import type { BusinessLongTermView } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { cn } from "../../../lib/utils";
import { ToneBox } from "./FinanceBits";
import { ExpectedVerdictPill, longTermRowSub } from "./LongTermBits";
import {
  longTermAgeMonths,
  longTermBars,
  longTermExpected,
  longTermStory,
  type LongTermBar,
  type LongTermRow,
  type LongTermStory,
} from "./long-term-model";
import { useOverviewFormat, type OverviewFormat } from "./overview-format";
import { ReturnsVerdictPill } from "./ReturnsBits";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * The sentence under the chart (the draft's examples: "Harcama 60 günde dönmüyor ama tahmine göre 4. ayda dönüyor; 12
 * ayda her 1 $ 1,35 $ getiriyor."): whether the spend came back at 60 days, else when (measured or forecast), the
 * measured 6- and 12-month values of older cohorts, the 12-month forecast behind the expected verdict, and the "Dikkat"
 * sentence of a brand-search campaign.
 */
export function longTermStoryText(story: LongTermStory, brandSearch: boolean, fmt: Pick<OverviewFormat, "ratio">, t: Translate): string {
  const opening = story.opening;
  const parts: string[] = [];
  if (opening.kind === "back60") parts.push(t("financeLongTerm.detail.story.back60"));
  else if (opening.kind === "backLater") {
    parts.push(
      t(opening.measured ? "financeLongTerm.detail.story.backLaterMeasured" : "financeLongTerm.detail.story.backLaterEstimated", {
        months: opening.months,
      }),
    );
  } else if (opening.kind === "never") {
    parts.push(t(opening.measured ? "financeLongTerm.detail.story.neverMeasured" : "financeLongTerm.detail.story.neverEstimated"));
  } else parts.push(t("financeLongTerm.detail.story.notBack60"));
  if (story.sixMonths) parts.push(t("financeLongTerm.detail.story.sixMonths", { ratio: fmt.ratio(story.sixMonths) }));
  if (story.twelveMeasured) parts.push(t("financeLongTerm.detail.story.twelveMeasured", { ratio: fmt.ratio(story.twelveMeasured) }));
  if (story.expected12) {
    const ratio = fmt.ratio(story.expected12);
    // Older cohorts already reached 12 months: the forecast reads today's 60-day value forward, said as such. Else the
    // opening may already have said "tahmine göre", and the 12-month sentence does not repeat it.
    const forecastSaid = (opening.kind === "backLater" || opening.kind === "never") && !opening.measured;
    parts.push(
      story.twelveMeasured
        ? t("financeLongTerm.detail.story.expectedAfterMeasured", { ratio })
        : t(forecastSaid ? "financeLongTerm.detail.story.twelveEstimatedShort" : "financeLongTerm.detail.story.twelveEstimated", { ratio }),
    );
  }
  if (brandSearch) parts.push(t("financeLongTerm.detail.story.brand"));
  return parts.join(" ");
}

/** "60 gün", "4 ay" … "12 ay". */
function ageLabel(ageDays: number, t: Translate): string {
  const months = longTermAgeMonths(ageDays);
  return months === null ? t("financeLongTerm.detail.age60") : t("financeLongTerm.detail.ageMonths", { months });
}

/**
 * "Her 1 $ zamanla ne kadar geri geliyor?": one bar per age on one scale, measured bars solid and forecast bars dashed,
 * with the 1,00 $ line where the spend came back. No chart library: the box has `role="img"` and a label that reads
 * every value with its kind; an age without a value has no bar ("tahmin yok" when the row has no forecast).
 */
function LongTermChart({ row, noForecast }: { row: LongTermRow; noForecast: boolean }) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const titleId = useId();
  const { bars, targetPercent } = longTermBars(row);
  const line = fmt.ratio("1.0000");
  const empty = noForecast ? t("financeLongTerm.detail.noForecast") : t("financeLongTerm.detail.notMeasured");
  const kind = (bar: LongTermBar) =>
    bar.ratio === null ? empty : bar.measured ? t("financeLongTerm.detail.measured") : t("financeLongTerm.detail.estimated");
  const label = t("financeLongTerm.detail.chartLabel", {
    name: row.name,
    values: bars
      .map((bar) => t("financeLongTerm.detail.chartPoint", { age: ageLabel(bar.ageDays, t), value: bar.ratio === null ? "—" : fmt.ratio(bar.ratio), kind: kind(bar) }))
      .join(", "),
    line,
  });

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2.5" data-finance-long-term-chart="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeLongTerm.detail.chartTitle")}
        </h3>
        <span className="inline-flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-xs bg-muted-foreground" />
            {t("financeLongTerm.detail.legendMeasured")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 rounded-xs border border-dashed border-muted-foreground bg-muted" />
            {t("financeLongTerm.detail.legendEstimated")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="w-4.5 border-t-2 border-dashed border-muted-foreground" />
            {t("financeLongTerm.detail.legendLine", { line })}
          </span>
        </span>
      </div>
      <div role="img" aria-label={label} className="h-56 border-b border-border px-2 pt-5" data-finance-long-term-bars="">
        {/* The line and the bars are measured against one box (as in ReturnCurve), so `bottom: X%` and `height: X%` agree. */}
        <div className="relative h-full" data-finance-chart-scale="">
          <span
            aria-hidden="true"
            className="absolute inset-x-0 border-t-2 border-dashed border-muted-foreground"
            style={{ bottom: `${targetPercent}%` }}
            data-finance-long-term-line=""
          />
          <div aria-hidden="true" className="flex h-full items-end gap-3">
            {bars.map((bar) => (
              <div
                key={bar.ageDays}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                data-finance-long-term-bar={bar.ageDays}
                data-measured={bar.ratio === null ? "none" : bar.measured ? "measured" : "estimated"}
              >
                <span className="text-xs font-semibold tabular-nums text-foreground">{bar.ratio === null ? "—" : fmt.ratio(bar.ratio)}</span>
                {bar.ratio === null ? null : (
                  <span
                    className={cn(
                      "w-full max-w-14 rounded-t",
                      bar.measured ? "bg-muted-foreground" : "border-2 border-b-0 border-dashed border-muted-foreground bg-muted",
                    )}
                    style={{ height: `${bar.heightPercent}%` }}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div aria-hidden="true" className="flex gap-3 px-2">
        {bars.map((bar) => (
          <span key={bar.ageDays} className="flex min-w-0 flex-1 flex-col items-center gap-px text-center">
            <span className="text-xs font-medium text-foreground">{ageLabel(bar.ageDays, t)}</span>
            <span className="text-xs text-muted-foreground">{kind(bar)}</span>
          </span>
        ))}
      </div>
    </section>
  );
}

/** A note under the chart: why there is no forecast, or that a forecast stands on the product's cohorts. */
function DetailNote({ kind, title, text }: { kind: string; title?: string; text: string }) {
  return (
    <ToneBox tone="neutral" role="note" className="flex flex-col gap-1 px-4 py-3" data-finance-long-term-note={kind}>
      {title ? <span className="text-sm font-semibold">{title}</span> : null}
      <span className="text-(length:--text-compact) leading-relaxed text-foreground">{text}</span>
    </ToneBox>
  );
}

/**
 * Fork (finance, phase 3): the selected ad campaign of "60 günden sonrası" (draft FinansUzunVade, doc §6.5): its 60-day
 * verdict next to the dashed expected 12-month one, the chart of every age with the sentence under it, the note when
 * there is no forecast (fewer than 6 months of history, or no cohort of the campaign or its product reached 12 months)
 * or when a forecast stands on the product's cohorts, or why there is nothing to show yet (Erken, or no 60-day value).
 */
export function LongTermDetail({
  row,
  products,
  minHistory,
}: {
  row: LongTermRow;
  /** The view's products (`name` null for one the viewer may not read). */
  products: BusinessLongTermView["products"];
  minHistory: { days: number; months: number };
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const story = longTermStory(row);
  const expected = longTermExpected(row);
  const sub = longTermRowSub(row, products, t);
  const empty = row.verdict60 === "early" ? "early" : "no60";
  const history = typeof row.historyDays === "number" ? t("financeLongTerm.detail.historyDays", { history: row.historyDays }) : null;

  return (
    <section
      aria-label={t("financeLongTerm.detail.label")}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5"
      data-finance-long-term-detail={row.campaignId}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-base font-semibold text-foreground">{row.name}</h2>
          <span className="text-(length:--text-compact) text-muted-foreground">{sub}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-(length:--text-compact) text-muted-foreground" data-finance-long-term-verdicts="">
          <span>{t("financeLongTerm.detail.verdict60")}</span>
          <ReturnsVerdictPill verdict={row.verdict60} />
          <ArrowRight aria-hidden="true" className="size-3.5 shrink-0" />
          <span>{t("financeLongTerm.detail.expected12")}</span>
          <ExpectedVerdictPill expected={expected} />
        </div>
      </div>
      {story ? (
        <>
          <LongTermChart row={row} noForecast={story.noForecast !== null} />
          <p className="text-sm leading-relaxed text-foreground" data-finance-long-term-story={story.opening.kind}>
            {longTermStoryText(story, row.brandSearch, fmt, t)}
          </p>
          {story.noForecast === "history_too_short" ? (
            <DetailNote
              kind="history_too_short"
              title={t("financeLongTerm.detail.historyShortTitle")}
              text={[t("financeLongTerm.detail.historyShortText", { days: minHistory.days, months: minHistory.months }), history]
                .filter(Boolean)
                .join(" ")}
            />
          ) : story.noForecast === "no_multiplier" ? (
            <DetailNote kind="no_multiplier" title={t("financeLongTerm.detail.noMultiplierTitle")} text={t("financeLongTerm.detail.noMultiplierText")} />
          ) : null}
          {story.fromProduct ? <DetailNote kind="from_product" text={t("financeLongTerm.detail.fromProduct")} /> : null}
        </>
      ) : (
        <div className="flex flex-col gap-1.5 rounded-xl border border-dashed border-border px-6 py-7" data-finance-long-term-nothing={empty}>
          <span className="text-sm font-semibold text-foreground">{t(`financeLongTerm.detail.${empty}Title`)}</span>
          <span className="text-sm leading-relaxed text-muted-foreground">{t(`financeLongTerm.detail.${empty}Text`, { months: minHistory.months })}</span>
        </div>
      )}
    </section>
  );
}
