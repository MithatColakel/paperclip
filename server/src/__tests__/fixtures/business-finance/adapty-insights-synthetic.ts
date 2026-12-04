/**
 * Fork (finance) plan 2026-12-04 Faz 1: synthetic Adapty answers to the insight reads, in the shapes measured on 2026-12-04
 * (doc/business-finance.md §8.8.8; `providers/adapty-insights.ts`). Made-up numbers only; never a real app, company or
 * figure, and nothing here reaches Adapty. Used through `syntheticAdaptyReturnsFetcher`'s `answer` hook, so every other
 * call (analytics windows, campaign cohorts, the campaign funnel) keeps its own synthetic answer.
 */
import type { SyntheticReturnsCall } from "./adapty-returns-synthetic.js";

const DAY_MS = 86_400_000;
const plusDays = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });

export interface SyntheticInsightOptions {
  /** Yesterday in the finance zone. */
  asOfDay: string;
  /** Installs of a cohort (made up). */
  cohortInstalls?: (unit: "week" | "month", start: string) => number;
  /** Payers of a cohort: 30 or more gets a forecast (made up). */
  cohortPayers?: (unit: "week" | "month", start: string) => number;
}

/** Cohort starts of a range: Mondays for weeks, the 1st for months (the planner sends aligned ranges). */
function cohortStarts(unit: "week" | "month", from: string, to: string): string[] {
  const starts: string[] = [];
  if (unit === "week") {
    for (let day = from; day <= to; day = plusDays(day, 7)) starts.push(day);
    return starts;
  }
  let [year, month] = from.split("-").map(Number) as [number, number];
  for (;;) {
    const start = `${year}-${String(month).padStart(2, "0")}-01`;
    if (start > to) return starts;
    starts.push(start);
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
}
function cohortEnd(unit: "week" | "month", start: string): string {
  if (unit === "week") return plusDays(start, 6);
  const [year, month] = start.split("-").map(Number) as [number, number];
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
  return plusDays(next, -1);
}

/** A curves answer: per cohort, cumulative revenue 0.10 $ per install per 10 days of age (made up), and a forecast. */
function curvesAnswer(body: Record<string, unknown> & { filters: Record<string, unknown> }, options: SyntheticInsightOptions): unknown {
  const [from, to] = body.filters.date as [string, string];
  const unit = body.period_unit as "week" | "month";
  const ages = body.renewal_days as number[];
  const today = plusDays(options.asOfDay, 1);
  const data: unknown[] = [{ segment_start_date: from, type: "total", title: "Total", total_installs: 0, predict: null, values: [] }];
  for (const start of cohortStarts(unit, from, to)) {
    const installs = options.cohortInstalls?.(unit, start) ?? 1000;
    const payers = options.cohortPayers?.(unit, start) ?? 40;
    const end = cohortEnd(unit, start);
    const values = ages
      .filter((age) => plusDays(start, age) <= today)
      .map((age) => {
        const revenue = Math.round(installs * (age / 10) * 10) / 100;
        return {
          period: age,
          revenue_usd: revenue,
          proceeds_usd: Math.round(revenue * 85) / 100,
          net_revenue_usd: Math.round(revenue * 75) / 100,
          subscribers: Math.min(payers, Math.round(payers * (age / 30))),
          currently_active_period: plusDays(end, age) > options.asOfDay,
        };
      });
    const shown = payers >= 30 && end < options.asOfDay;
    const horizons = [3, 6, 9, 12, 18, 24];
    const block = (factor: number) => Object.fromEntries(horizons.flatMap((h) => [
      [`rev${h}`, shown ? installs * h * factor : null],
      [`ltv${h}`, shown ? (installs * h * factor) / payers : null],
    ]));
    data.push({
      segment_start_date: start,
      type: "single",
      title: start,
      total_installs: installs,
      total_paid_subscribers: payers,
      total_net_revenue_usd: values.length > 0 ? values[values.length - 1]!.net_revenue_usd : 0,
      predict: {
        revenue: block(0.04),
        revenue_v2: block(0.039),
        proceeds: block(0.034),
        after_tax: block(0.03),
        status: Object.fromEntries(horizons.map((h) => [`status_${h}`, shown ? 1 : 0])),
      },
      values,
    });
  }
  return { data };
}

/** One cohort month's paid retention (made up): 100 paid, 60, 45, then nobody yet. */
function retentionAnswer(): unknown {
  const step = (title: string, value: number, period: number) => ({ period, title, value, value_relative: value });
  return {
    data: [{ title: "Total", type: "total", first_value: 100, values: [step("Paid", 100, 1), step("2 Period", 60, 2), step("3 Period", 45, 3), step("4 Period", 0, 4)] }],
    title: "Subscription retention",
    metric_name: "Subscription retention",
    description: "",
    value_type: null,
  };
}

/** Grace or billing entries per day (made up): campaign 1500000001 one a day, "No Data" one every other day. */
function eventsAnswer(body: Record<string, unknown> & { filters: Record<string, unknown> }): unknown {
  const [from, to] = body.filters.date as [string, string];
  const days: string[] = [];
  for (let day = from; day <= to; day = plusDays(day, 1)) days.push(day);
  const stamp = (day: string) => `${day}T00:00:00.000000+0300`;
  const series = (title: string, type: string, count: (day: string, index: number) => number) => ({
    title, type, value: 0, value_from: null, value_to: null, value_to_finished: null,
    values: days.map((day, index) => ({ x: stamp(day), y: count(day, index) })),
  });
  const segmentation = body.segmentation as string;
  const labels = segmentation === "attribution_campaign"
    ? [["1500000001", "1500000001"], ["SAUDI ARABIA AUTO", "SAUDI ARABIA AUTO"]]
    : segmentation === "country"
      ? [["United Arab Emirates", "AE"]]
      : [["Weekly", "Weekly"], ["Monthly", "Monthly"]];
  const list = labels.map(([title, type], index) => series(title!, type!, (_day, at) => (index === 0 ? 1 : at % 3 === 0 ? 1 : 0)));
  list.push(series("No Data", "No Data", (_day, at) => (at % 2 === 0 ? 1 : 0)));
  list.push(series("Total", "total", (_day, at) => 1 + (at % 3 === 0 ? 1 : 0) + (at % 2 === 0 ? 1 : 0)));
  return { data: { common: { data: list, value: 0, title: body.chart_id, type: "count", metric_name: body.chart_id } } };
}

/** A keyword week (made up): two keyword ids, installs without a keyword, and the trial step's exit reasons. */
function keywordFunnelAnswer(): unknown {
  const steps = (installs: number, trials: number, paid: number, billing: number) => [
    { period: -2, title: "Install", value: installs, churn_reasons: [] },
    { period: -1, title: "Paywall displayed", value: Math.floor(installs / 2), churn_reasons: [] },
    {
      period: 0, title: "Trial", value: trials,
      churn_reasons: [
        { title: "Trial Expired", value: trials - paid - billing },
        { title: "Billing Issue Detected", value: billing },
        { title: "Entered Grace Period", value: billing > 0 ? 1 : 0 },
      ],
    },
    { period: 1, title: "Paid", value: paid, churn_reasons: [] },
  ];
  return {
    data: [
      { title: "Total", type: "total", values: steps(500, 60, 10, 6) },
      { title: "No Data", type: "single", values: steps(300, 30, 5, 3) },
      { title: "2200000001", type: "single", values: steps(150, 20, 4, 2) },
      { title: "2200000002", type: "single", values: steps(50, 10, 1, 1) },
    ],
  };
}

/**
 * The `answer` hook for `syntheticAdaptyReturnsFetcher`: answers the insight reads (cohorts by week or month, retention,
 * the grace and billing charts, the funnel split by keyword) and leaves every other call to the fixture. `fail` may answer
 * an insight call itself (an error status).
 */
export function syntheticInsightAnswer(options: SyntheticInsightOptions & { fail?: (call: SyntheticReturnsCall) => Response | undefined }) {
  return (call: SyntheticReturnsCall): Response | undefined => {
    const insight = call.url.endsWith("/metrics/retention/")
      || (call.kind === "cohort" && (call.body.period_unit === "week" || call.body.period_unit === "month"))
      || (call.kind === "analytics" && (call.body.chart_id === "grace_period" || call.body.chart_id === "billing_issue"))
      || (call.kind === "funnel" && call.body.segmentation === "attribution_creative");
    if (!insight) return undefined;
    const failed = options.fail?.(call);
    if (failed) return failed;
    if (call.url.endsWith("/metrics/retention/")) return json(retentionAnswer());
    if (call.kind === "cohort") return json(curvesAnswer(call.body, options));
    if (call.kind === "funnel") return json(keywordFunnelAnswer());
    return json(eventsAnswer(call.body));
  };
}

/** The insight reads among a fetcher's calls, as short labels. */
export function syntheticInsightCalls(calls: readonly SyntheticReturnsCall[]): string[] {
  return calls.flatMap((call) => {
    const date = call.body.filters.date as [string, string];
    if (call.url.endsWith("/metrics/retention/")) return [`retention:${(call.body.filters.duration as string[])[0]}:${date[0]}:${date[1]}`];
    if (call.kind === "cohort" && (call.body.period_unit === "week" || call.body.period_unit === "month")) {
      const segment = call.body.filters.duration ?? call.body.filters.country ?? call.body.filters.attribution_creative ?? ["all"];
      return [`curves:${(segment as string[])[0]}:${call.body.period_unit}:${date[0]}:${date[1]}`];
    }
    if (call.kind === "analytics" && (call.body.chart_id === "grace_period" || call.body.chart_id === "billing_issue")) {
      return [`events:${call.body.chart_id}:${call.body.segmentation}:${date[0]}:${date[1]}`];
    }
    if (call.kind === "funnel" && call.body.segmentation === "attribution_creative") return [`keywords:${date[0]}:${date[1]}`];
    return [];
  });
}
