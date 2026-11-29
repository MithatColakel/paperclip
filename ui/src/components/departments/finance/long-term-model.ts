/**
 * Fork (finance, phase 3): the rules of "60 günden sonrası" (draft FinansUzunVade, doc/business-finance.md §6.5,
 * §11.1), kept free of React so every state can be tested. Every figure comes from the server
 * (`GET /returns/long-term`, the shared `calc-long-term.ts` rules): each age is measured from the cohorts that reached
 * it, the rest is forecast from the campaign's own multipliers (else its product's), there is no forecast below the
 * minimum history (180 days) and no annual-renewal model (§13.3 item 27). This file only picks the cells, the words and
 * the display bars. The 60-day verdict stays the verdict: the expected 12-month one is drawn dashed beside it and never
 * replaces it.
 */
import {
  BUSINESS_LONG_TERM_POINT_AGES,
  compareDecimal,
  type BusinessLongTermNoForecastReason,
  type BusinessLongTermPointAge,
  type BusinessLongTermView,
  type BusinessMonth,
  type BusinessVerdict,
} from "@paperclipai/shared";

/**
 * "60 günden sonrası" (phase 3): under Getiri, not a tab; owners and marketing deciders while `features.longTerm` is on.
 * `?month=` picks the period and `?campaign=<campaign id>` the selected row.
 */
export const FINANCE_LONG_TERM_PATH = "/finance/returns/long-term";

export type LongTermRow = BusinessLongTermView["rows"][number];
export type LongTermPoint = LongTermRow["points"][number];
export type LongTermAge = BusinessLongTermPointAge;

/** The months an age reads as ("4 ay", "6 ay", "9 ay", "12 ay"); null for the 60-day age, which reads in days. */
export function longTermAgeMonths(ageDays: number): number | null {
  if (ageDays < 120) return null;
  return ageDays >= 365 ? 12 : Math.round(ageDays / 30);
}

/** The page with a period other than the current one and a campaign selected (Getiri's link carries both). */
export function longTermHref(input: { month?: BusinessMonth | null; campaignId?: string | null } = {}): string {
  const params = new URLSearchParams();
  if (input.month) params.set("month", input.month);
  if (input.campaignId) params.set("campaign", input.campaignId);
  const query = params.toString();
  return query ? `${FINANCE_LONG_TERM_PATH}?${query}` : FINANCE_LONG_TERM_PATH;
}

/** The minimum history of a forecast in days and in the months the page words it in ("En az 6 aylık geçmiş"). */
export function longTermMinHistory(rules: Pick<BusinessLongTermView["rules"], "minHistoryDays">): { days: number; months: number } {
  const days = rules.minHistoryDays;
  return { days, months: Math.max(1, Math.round(days / 30)) };
}

/** At or above 1,00 $: the spend came back by that age. False for null and for a value that is not a decimal. */
export function ratioCameBack(ratio: string | null | undefined): boolean {
  if (ratio === null || ratio === undefined) return false;
  try {
    return compareDecimal(ratio, "1") >= 0;
  } catch {
    return false;
  }
}

export interface LongTermCell {
  ageDays: LongTermAge;
  ratio: string | null;
  /** Measured from cohorts that reached the age; false for a forecast and for an age without a value. */
  measured: boolean;
  /** The spend had come back by this age (1,00 $ or more), measured or forecast. */
  back: boolean;
  /** A forecast built on the product's cohorts, because the campaign had none of that age. */
  fromProduct: boolean;
}

/** One age of a row; an age the server did not send reads as no value. */
export function longTermCell(row: Pick<LongTermRow, "points">, ageDays: LongTermAge): LongTermCell {
  const point = row.points.find((entry) => entry.ageDays === ageDays);
  const ratio = point?.ratio ?? null;
  const measured = ratio !== null && point?.measured === true;
  return { ageDays, ratio, measured, back: ratioCameBack(ratio), fromProduct: ratio !== null && !measured && point?.multiplier === "product" };
}

/** Every age of a row in the page's order (60 days, 4, 6, 9 and 12 months; `BUSINESS_LONG_TERM_POINT_AGES`). */
export function longTermCells(row: Pick<LongTermRow, "points">): LongTermCell[] {
  return BUSINESS_LONG_TERM_POINT_AGES.map((ageDays) => longTermCell(row, ageDays));
}

export type LongTermExpected =
  /**
   * The expected 12-month verdict (§4.5's thresholds on the 12-month forecast); `changed` when it differs from the
   * 60-day verdict, `fromProduct` when the forecast used the product's multiplier.
   */
  | { kind: "verdict"; verdict: BusinessVerdict; ratio: string; changed: boolean; fromProduct: boolean }
  /** No forecast while the 60-day verdict is Erken: the draft's dashed "Erken". */
  | { kind: "early" }
  /** No forecast, with the server's reason (fewer than 6 months of history, no 60-day value, no cohort of 12 months). */
  | { kind: "none"; reason: BusinessLongTermNoForecastReason | null };

/** "12 ayda beklenen": the server's expected verdict, never one computed here. */
export function longTermExpected(row: Pick<LongTermRow, "expected12" | "verdict60" | "reasonNoForecast">): LongTermExpected {
  if (row.expected12) {
    return {
      kind: "verdict",
      verdict: row.expected12.verdict,
      ratio: row.expected12.ratio,
      changed: row.expected12.verdict !== row.verdict60,
      fromProduct: row.expected12.multiplier === "product",
    };
  }
  if (row.verdict60 === "early") return { kind: "early" };
  return { kind: "none", reason: row.reasonNoForecast ?? null };
}

export interface LongTermBar extends LongTermCell {
  /** 0–100 of the chart's height; 0 for an age without a value. */
  heightPercent: number;
}

/** A ratio as a number for display bars only (amounts never go through floating point). */
function ratioNumber(ratio: string | null): number | null {
  if (ratio === null) return null;
  const value = Number(ratio);
  return Number.isFinite(value) ? value : null;
}

/**
 * The bars of "Her 1 $ zamanla ne kadar geri geliyor?": one per age on one scale with the drafts' 12 % headroom above
 * the tallest bar (never below 1,00 $, so the line where the spend came back always shows), and that line's height.
 */
export function longTermBars(row: Pick<LongTermRow, "points">): { bars: LongTermBar[]; targetPercent: number } {
  const cells = longTermCells(row);
  const values = cells.map((cell) => ratioNumber(cell.ratio)).filter((value): value is number => value !== null);
  const top = Math.max(1, ...values) * 1.12;
  const bars = cells.map((cell) => {
    const value = ratioNumber(cell.ratio);
    return { ...cell, heightPercent: value === null ? 0 : Math.max(2, Math.round((Math.max(0, value) / top) * 100)) };
  });
  return { bars, targetPercent: Math.round((1 / top) * 100) };
}

export type LongTermOpening =
  /** "Harcama 60 günde dönüyor." */
  | { kind: "back60" }
  /** Not back at 60 days, back at a later age ("ama tahmine göre 4. ayda dönüyor" / "ama 4. ayda döndü"). */
  | { kind: "backLater"; months: number; measured: boolean }
  /** Not back at 60 days and the 12-month value is below 1,00 $ too ("12 ayda da dönmüyor"). */
  | { kind: "never"; measured: boolean }
  /** Not back at 60 days, and nothing is known later (no forecast). */
  | { kind: "notBack60" };

export interface LongTermStory {
  opening: LongTermOpening;
  /** The 6-month value when it was measured ("6 ayda her 1 $ 2,35 $ getirdi"); a forecast is told by the chart. */
  sixMonths: string | null;
  /** The 12-month value the campaign's older cohorts reached ("12 ayda her 1 $ … getirdi"); null while none is a year old. */
  twelveMeasured: string | null;
  /**
   * The 12-month forecast behind the expected verdict (`expected12`: today's 60-day value times the 365-day multiplier,
   * always an estimate, also where the 12-month point is measured).
   */
  expected12: string | null;
  /** Why there is no forecast (the server's reason); null when the row has one. */
  noForecast: BusinessLongTermNoForecastReason | null;
  /** Some forecast age stands on the product's cohorts, because the campaign had none that old. */
  fromProduct: boolean;
}

/**
 * The sentence under the chart, from the row's ages: whether the spend came back at 60 days, else at which later age
 * (measured or forecast), the measured 6-month value and the 12-month value. Null while there is no 60-day value: the
 * panel then explains why there is nothing to show (Erken, or not 60 days old yet).
 */
export function longTermStory(row: Pick<LongTermRow, "points" | "reasonNoForecast" | "expected12">): LongTermStory | null {
  const cells = longTermCells(row);
  const sixty = cells[0];
  if (!sixty || sixty.ratio === null) return null;
  const twelveCell = cells.find((cell) => cell.ageDays === 365);
  const twelve = twelveCell && twelveCell.ratio !== null ? { ratio: twelveCell.ratio, measured: twelveCell.measured } : null;
  let opening: LongTermOpening;
  if (sixty.back) {
    opening = { kind: "back60" };
  } else {
    const firstBack = cells.slice(1).find((cell) => cell.ratio !== null && cell.back);
    if (firstBack) opening = { kind: "backLater", months: longTermAgeMonths(firstBack.ageDays) ?? 12, measured: firstBack.measured };
    else if (twelve) opening = { kind: "never", measured: twelve.measured };
    else opening = { kind: "notBack60" };
  }
  const six = cells.find((cell) => cell.ageDays === 180);
  return {
    opening,
    sixMonths: six && six.ratio !== null && six.measured ? six.ratio : null,
    twelveMeasured: twelve && twelve.measured ? twelve.ratio : null,
    expected12: row.expected12?.ratio ?? null,
    noForecast: row.expected12 ? null : (row.reasonNoForecast ?? null),
    fromProduct: cells.some((cell) => cell.fromProduct) || row.expected12?.multiplier === "product",
  };
}

/**
 * "12 ay (tahmini)" in the table: the 12-month forecast behind the expected verdict (`expected12.ratio`), never the
 * measured 12-month value of older cohorts, so the value and the dashed verdict beside it always agree (§6.5).
 */
export function longTermExpectedCell(row: Pick<LongTermRow, "expected12">): LongTermCell {
  const ratio = row.expected12?.ratio ?? null;
  return { ageDays: 365, ratio, measured: false, back: ratioCameBack(ratio), fromProduct: ratio !== null && row.expected12?.multiplier === "product" };
}

/** The row `?campaign=` names when it is listed, else the first row. */
export function selectedLongTermRow(rows: readonly LongTermRow[], wantedId: string | null | undefined): LongTermRow | null {
  return rows.find((row) => row.campaignId === wantedId) ?? rows[0] ?? null;
}

export type LongTermProduct =
  /** The campaign names no product. */
  | { kind: "all" }
  /** A product the viewer may not read: the server hides its name (decision 6 of phase 1b). */
  | { kind: "hidden" }
  | { kind: "named"; name: string };

/**
 * The row's product as the line under its name says it, from the view's `products`. Decision 7 of the phase-3
 * integration: the server always sends `projectId` and `products`, so every row names its product.
 */
export function longTermProduct(row: Pick<LongTermRow, "projectId">, products: BusinessLongTermView["products"]): LongTermProduct {
  if (row.projectId === null) return { kind: "all" };
  const name = products.find((product) => product.projectId === row.projectId)?.name ?? null;
  return name ? { kind: "named", name } : { kind: "hidden" };
}

// ---------------------------------------------------------------------------
// The long-term reads of each Adapty source (decision 2 of the phase-3 integration)
// ---------------------------------------------------------------------------

export type LongTermRead = BusinessLongTermView["reads"][number];

export type LongTermReadSource =
  /** The source names no product, or one the view does not list: "Adapty". */
  | { kind: "plain" }
  /** A product the viewer may not read: its name is hidden. */
  | { kind: "hidden" }
  | { kind: "named"; name: string };

/** The source of a read, named by its product from the view's `products`. */
export function longTermReadSource(read: Pick<LongTermRead, "projectId">, products: BusinessLongTermView["products"]): LongTermReadSource {
  if (read.projectId === null) return { kind: "plain" };
  const product = products.find((entry) => entry.projectId === read.projectId);
  if (!product) return { kind: "plain" };
  return product.name ? { kind: "named", name: product.name } : { kind: "hidden" };
}

/**
 * The Adapty sources whose long-term cohort reads are not verified yet ("doğrulanmadı": none has succeeded) or whose
 * latest one failed ("okunamadı"), in the server's order; a source whose reads work is left out. Such a failure is
 * recorded for this page only: it never changes the source's status, failure count or next pull, so the daily P&L feed
 * keeps running while the request bodies beyond 60 days are unverified against the account.
 */
export function longTermReadIssues(
  view: Pick<BusinessLongTermView, "reads" | "products">,
): Array<LongTermRead & { source: LongTermReadSource }> {
  return view.reads.filter((read) => read.state !== "ok").map((read) => ({ ...read, source: longTermReadSource(read, view.products) }));
}
