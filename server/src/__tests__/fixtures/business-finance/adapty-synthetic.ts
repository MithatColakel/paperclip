/**
 * Fork (finance): synthetic Adapty Analytics Export answers for tests. Made-up numbers only; never a real app,
 * company or figure, and nothing here reaches Adapty.
 *
 * The shapes follow what Phase 0 part A recorded (2026-11-28) and the JSON fixtures next to this file mirror:
 * `data.<metric>.data[]` series `{ type, title, values: [{ x, y }] }` plus a `type: "total"` series, money under
 * `revenue` / `proceeds` / `net_revenue`, counts under `common`, `x` = the local start of the day with its offset.
 */

/** Charts whose answer carries the three money metrics; every other chart answers under `common`. */
export const SYNTHETIC_ADAPTY_MONEY_CHARTS: ReadonlySet<string> = new Set(["revenue", "refund_money"]);

export interface SyntheticAdaptyBody {
  chart_id: string;
  filters: { date: [string, string] } & Record<string, unknown>;
  period_unit?: string;
  segmentation?: string;
  format?: string;
}

/** The calendar day after `YYYY-MM-DD`. */
function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** Every day of an inclusive `filters.date` range. */
export function syntheticAdaptyDays(range: readonly [string, string]): string[] {
  const days: string[] = [];
  for (let day = range[0]; day <= range[1]; day = nextDay(day)) days.push(day);
  return days;
}

function metricObject(series: unknown[], value: number, unit: string | null): Record<string, unknown> {
  return {
    data: series,
    value,
    value_from: null,
    value_to: null,
    compare_value_from: null,
    compare_value_to: null,
    title: "synthetic",
    type: "multi",
    default_aggregation: "sum",
    description: "<div>synthetic description</div>",
    metric_name: "Synthetic",
    is_json: true,
    unit,
    recommended_period: null,
  };
}

/** An answer with no series for a chart (a valid "nothing happened" answer of the right metric keys). */
export function syntheticAdaptyEmptyAnswer(chartId: string): unknown {
  if (SYNTHETIC_ADAPTY_MONEY_CHARTS.has(chartId)) {
    return { data: { revenue: metricObject([], 0, "USD"), proceeds: metricObject([], 0, "USD"), net_revenue: metricObject([], 0, "USD") } };
  }
  return { data: { common: metricObject([], 0, null) } };
}

export interface SyntheticAdaptyDayMoney {
  gross: number;
  proceeds: number;
  net: number;
}

export interface SyntheticAdaptyOptions {
  /** Offset of `x` (the finance zone's offset at local midnight); "+0300" for Europe/Istanbul. */
  offset?: string;
  /** ISO code of the one synthetic country of the `country` segmentation. */
  country?: string;
  /** The `period` series title every amount sits in. */
  periodLabel?: string;
  /** Money of every requested day (all acquisitions). */
  perDay: SyntheticAdaptyDayMoney;
  /** The ad-attributed part of `perDay` (answer to the `attribution_status` filter); none by default. */
  adsPerDay?: SyntheticAdaptyDayMoney;
  /** Refunded customer price of every day (`refund_money`, all acquisitions). */
  refundsPerDay?: number;
  /** Daily counts per count chart (0 when absent). `subscriptions_new` is split into non_organic and organic halves. */
  counts?: Partial<Record<"subscriptions_new" | "subscriptions_active" | "subscriptions_expired" | "trials_new" | "refund_events", number>>;
}

/** The synthetic answer to one analytics body. */
export function syntheticAdaptyAnswer(body: SyntheticAdaptyBody, options: SyntheticAdaptyOptions): unknown {
  const days = syntheticAdaptyDays(body.filters.date);
  const offset = options.offset ?? "+0300";
  const stamp = (day: string) => `${day}T00:00:00${offset}`;
  const series = (type: string | number, title: string, value: (day: string) => number) => ({
    type,
    title,
    values: days.map((day) => ({ x: stamp(day), y: value(day) })),
  });
  const ads = typeof body.filters.attribution_status !== "undefined";
  if (SYNTHETIC_ADAPTY_MONEY_CHARTS.has(body.chart_id)) {
    const refunds = body.chart_id === "refund_money";
    const money: SyntheticAdaptyDayMoney = refunds
      ? { gross: ads ? 0 : options.refundsPerDay ?? 0, proceeds: 0, net: 0 }
      : ads ? options.adsPerDay ?? { gross: 0, proceeds: 0, net: 0 } : options.perDay;
    const segment = body.segmentation === "country"
      ? { type: options.country ?? "US", title: "Synthetic country" }
      : body.segmentation === "period" ? { type: 2, title: options.periodLabel ?? "Renewal 1" } : null;
    const metric = (key: keyof SyntheticAdaptyDayMoney) => {
      const list = [series("total", "Total", () => money[key])];
      if (segment) list.unshift(series(segment.type, segment.title, () => money[key]));
      return metricObject(list, money[key] * days.length, "USD");
    };
    return { data: { revenue: metric("gross"), proceeds: metric("proceeds"), net_revenue: metric("net") } };
  }
  const chart = body.chart_id as keyof NonNullable<SyntheticAdaptyOptions["counts"]>;
  const daily = options.counts?.[chart] ?? 0;
  if (body.segmentation === "attribution_status") {
    const adsPart = Math.ceil(daily / 2);
    const list = [
      series("non_organic", "non_organic", () => adsPart),
      series("organic", "organic", () => daily - adsPart),
      series("total", "Total", () => daily),
    ];
    return { data: { common: metricObject(list, daily * days.length, null) } };
  }
  const snapshot = body.chart_id === "subscriptions_active";
  return { data: { common: metricObject([series("total", "Total", () => daily)], snapshot ? daily : daily * days.length, null) } };
}

/** A `fetch` stand-in that answers every analytics body synthetically and records the bodies it saw. */
export function syntheticAdaptyFetcher(options: SyntheticAdaptyOptions) {
  const bodies: SyntheticAdaptyBody[] = [];
  const fetcher = async (_url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as SyntheticAdaptyBody;
    bodies.push(body);
    return new Response(JSON.stringify(syntheticAdaptyAnswer(body, options)), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetcher, bodies };
}
