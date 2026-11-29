/**
 * Fork (finance) phase 2: synthetic Adapty cohort and funnel answers for tests. Synthetic: made-up numbers in the shapes
 * Phase 0 part A recorded (the same shapes as `adapty-cohort.synthetic.json` and `adapty-funnel.synthetic.json`); never a
 * real app, company or figure, and nothing here reaches Adapty.
 *
 * - Cohort (`…/metrics/cohort/`, one campaign per request): one `type: "single"` segment per install day that has
 *   installs (a day without installs has no segment) plus a `type: "total"` segment; each segment's `values[]` has the
 *   `renewal_days` periods that have started, then one period per day up to today, cumulative, with `revenue_usd`,
 *   `proceeds_usd`, `net_revenue_usd`, `subscribers` and `currently_active_period` (true until installDay + period has
 *   passed `asOfDay`).
 * - Funnel (`…/metrics/funnel/`, `segmentation: "attribution_campaign"`): one series per campaign key (`title` = `type` =
 *   the key), a "No Data" series and a `type: "total"` series, with the steps Install, Paywall displayed, Trial, Paid
 *   and 2 Period.
 * - Anything else is an analytics body, answered by `syntheticAdaptyAnswer`.
 */
import { syntheticAdaptyAnswer, type SyntheticAdaptyBody, type SyntheticAdaptyOptions } from "./adapty-synthetic.js";

const DAY_MS = 86_400_000;
function plusDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}
/** Two decimals, as Adapty prints dollar amounts. */
function cents(value: number): number {
  return Math.round(value * 100) / 100;
}

export const SYNTHETIC_RENEWAL_DAYS: readonly number[] = [7, 14, 21, 30, 45, 60];

export interface SyntheticCohortOptions {
  /** Yesterday in the finance zone; today (asOfDay + 1) is the last period Adapty lists. */
  asOfDay: string;
  /** Installs of a campaign on an install day; 0 means no segment that day. */
  installs: (campaignKey: string, installDay: string) => number;
  /** Cumulative revenue per install at a period (made up; default period ÷ 10, flat after day 60). */
  revenuePerInstall?: (period: number, campaignKey: string, installDay: string) => number;
}

interface CohortBody {
  filters: { date: [string, string]; attribution_campaign?: string[] };
  renewal_days?: number[];
}

function cohortValue(period: number, revenue: number, subscribers: number, active: boolean) {
  return {
    arpas_usd: 0, appas_usd: 0, anrpas_usd: 0, anrppu_usd: 0, apppu_usd: 0, arppu_usd: 0, anrpu_usd: 0, appu_usd: 0, arpu_usd: 0,
    installs: 0,
    period,
    revenue_usd: cents(revenue),
    proceeds_usd: cents(revenue * 0.85),
    net_revenue_usd: cents(revenue * 0.75),
    revenue_relative: 0, proceeds_relative: 0, net_revenue_relative: 0,
    subscriptions: subscribers, subscriptions_relative: 0, subscribers, subscribers_relative: 0,
    currently_active_period: active,
  };
}

/** The synthetic answer to one cohort body. */
export function syntheticAdaptyCohortAnswer(body: CohortBody, options: SyntheticCohortOptions): unknown {
  const [from, to] = body.filters.date;
  const key = body.filters.attribution_campaign?.[0] ?? "";
  const renewal = body.renewal_days ?? [...SYNTHETIC_RENEWAL_DAYS];
  const today = plusDays(options.asOfDay, 1);
  const perInstall = options.revenuePerInstall ?? ((period: number) => Math.min(period, 60) / 10);
  const segments: unknown[] = [];
  let totalInstalls = 0;
  for (let day = from; day <= to; day = plusDays(day, 1)) {
    const installs = options.installs(key, day);
    if (installs <= 0) continue;
    totalInstalls += installs;
    const periods = renewal.filter((period) => plusDays(day, period) <= today);
    for (let period = renewal[renewal.length - 1]! + 1; plusDays(day, period) <= today; period += 1) periods.push(period);
    segments.push({
      segment_start_date: day,
      type: "single",
      title: day,
      total_installs: installs,
      total_subscriptions: 0,
      total_paid_subscribers: 0,
      total_revenue_usd: 0,
      predict: null,
      values: periods.map((period) =>
        cohortValue(period, installs * perInstall(period, key, day), Math.floor(installs / 10), plusDays(day, period) > options.asOfDay)),
    });
  }
  const total = {
    segment_start_date: from,
    type: "total",
    title: "Total",
    total_installs: totalInstalls,
    predict: null,
    values: renewal.map((period) => cohortValue(period, 0, 0, false)),
  };
  return { data: [total, ...segments] };
}

export interface SyntheticFunnelCampaign {
  key: string;
  installs: number;
  trials: number;
  paid: number;
}
export interface SyntheticFunnelOptions {
  /** The campaign series Adapty lists for an install day (made-up counts). */
  campaigns: (installDay: string) => SyntheticFunnelCampaign[];
  /** Installs without a campaign ("No Data"); none by default. */
  noData?: (installDay: string) => { installs: number; trials: number; paid: number };
}

function funnelSteps(counts: { installs: number; trials: number; paid: number }) {
  const step = (period: number, title: string, value: number) => ({
    period, title, value, value_relative: 0, relative_changes: 0,
    following_changes: { title: "Drop off", value: 0, value_relative: 0 }, churn_reason_title: "", churn_reasons: [], values: [],
  });
  return [
    step(-2, "Install", counts.installs),
    step(-1, "Paywall displayed", Math.floor(counts.installs * 0.8)),
    step(0, "Trial", counts.trials),
    step(1, "Paid", counts.paid),
    step(2, "2 Period", Math.floor(counts.paid / 3)),
  ];
}

/** The synthetic answer to one funnel body (the pull asks one install day at a time). */
export function syntheticAdaptyFunnelAnswer(body: { filters: { date: [string, string] } }, options: SyntheticFunnelOptions): unknown {
  const day = body.filters.date[0];
  const campaigns = options.campaigns(day);
  const noData = options.noData?.(day) ?? { installs: 0, trials: 0, paid: 0 };
  const sum = (field: "installs" | "trials" | "paid") => campaigns.reduce((total, campaign) => total + campaign[field], noData[field]);
  return {
    data: [
      { title: "Total", type: "total", values: funnelSteps({ installs: sum("installs"), trials: sum("trials"), paid: sum("paid") }) },
      ...campaigns.map((campaign) => ({ title: campaign.key, type: campaign.key, values: funnelSteps(campaign) })),
      { title: "No Data", type: "No Data", values: funnelSteps(noData) },
    ],
  };
}

export interface SyntheticReturnsCall {
  url: string;
  kind: "analytics" | "cohort" | "funnel";
  body: Record<string, unknown> & { filters: Record<string, unknown> };
  headers: Record<string, string>;
  at: number;
}

/**
 * A `fetch` stand-in for the whole pull: analytics, cohort and funnel bodies answered synthetically. `answer` may answer
 * a call itself (an error status, a broken body). The options are read on every call, so a test may move `asOfDay`.
 */
export function syntheticAdaptyReturnsFetcher(options: {
  analytics: SyntheticAdaptyOptions;
  cohort: SyntheticCohortOptions;
  funnel: SyntheticFunnelOptions;
  answer?: (call: SyntheticReturnsCall, index: number) => Response | undefined;
}) {
  const calls: SyntheticReturnsCall[] = [];
  const fetcher = async (url: string, init: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init.body)) as SyntheticReturnsCall["body"];
    const kind = url.endsWith("/metrics/cohort/") ? "cohort" : url.endsWith("/metrics/funnel/") ? "funnel" : "analytics";
    const call: SyntheticReturnsCall = { url, kind, body, headers: init.headers as Record<string, string>, at: Date.now() };
    calls.push(call);
    const answered = options.answer?.(call, calls.length - 1);
    if (answered) return answered;
    const payload = kind === "cohort"
      ? syntheticAdaptyCohortAnswer(body as unknown as CohortBody, options.cohort)
      : kind === "funnel"
        ? syntheticAdaptyFunnelAnswer(body as unknown as { filters: { date: [string, string] } }, options.funnel)
        : syntheticAdaptyAnswer(body as unknown as SyntheticAdaptyBody, options.analytics);
    return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetcher, calls };
}
