/**
 * Fork (finance) plan 2026-12-04, Faz 1: the Adapty side of the pull's insight reads (doc/business-finance.md §8.8.8). One
 * request per read, through the process-wide spacer of `adapty-http.ts`. The answers were measured in the account on
 * 2026-12-04 (Securefield, read-only; plan §5.5) and are binding here:
 * - Cohorts (`/metrics/cohort/`) by days (`period_type: "days"`, `renewal_days`) with `period_unit` week or month answer,
 *   per cohort, the cumulative `revenue_usd`, `proceeds_usd` and `net_revenue_usd` at each age, and a `predict` object
 *   whatever the period type: `{ revenue, revenue_v2, proceeds, after_tax: { rev3 … rev24, ltv3 … ltv24 }, status:
 *   { status_3 … status_24 } }`. Status 1 = forecast shown, 2 = horizon passed, 0 = none (under 30 payers, or the
 *   install period still open). `after_tax` is the net revenue (after the store's commission and tax) the returns use.
 * - The plan-type filter takes Adapty's duration labels ("Weekly", "Monthly", "Annual", "6 months", …) and keeps the
 *   installs whole; the keyword filter is `attribution_creative`, where Adapty carries Apple's keyword id.
 * - Retention (`/metrics/retention/`) answers `{ data: [{ type, title, first_value, values: [{ period, title, value }] }] }`
 *   with steps "Trial" (with trials), "Paid", "2 Period", "3 Period" …; split by cohort month or week it answers 500, so one
 *   request reads one cohort month.
 * - Grace and billing (`/metrics/analytics/`, charts `grace_period` and `billing_issue`) answer like the count charts
 *   (`data.common`): one series per campaign (the Apple campaign id; a few older entries carry the campaign's name), per
 *   country (ISO code as `type`) or per plan type, plus "No Data" and the total.
 * - The funnel split by `attribution_creative` answers like the campaign funnel (one series per keyword id, "No Data" for
 *   installs without a keyword); its trial step lists exit reasons (`adapty.ts`, `trialExits`).
 * Nothing here logs or stores a URL, a header or a body; errors carry a mapped code only.
 */
import { z } from "zod";
import {
  BUSINESS_CURVE_AGES, BUSINESS_INSIGHT_NONE, BUSINESS_INSIGHT_TOTAL, BUSINESS_PREDICTION_HORIZONS, BUSINESS_RETENTION_MAX_STEP,
  BUSINESS_SUBSCRIPTION_DURATIONS, BUSINESS_SUBSCRIPTION_EVENT_KINDS, addDays, emptyBusinessInsightRows, isBusinessDay,
  unitsToCents, type BusinessCohortCurveRow, type BusinessCohortPredictionRow, type BusinessDay, type BusinessInsightCohortUnit,
  type BusinessInsightRead, type BusinessInsightRows, type BusinessInsightSegment, type BusinessKeywordFunnelRow,
  type BusinessRetentionRow, type BusinessSubscriptionDuration, type BusinessSubscriptionEventRow,
} from "@paperclipai/shared";
import { BUSINESS_PULL_MAX_WINDOW_DAYS } from "../pull-schedule.js";
import {
  ADAPTY_ANALYTICS_URL, ADAPTY_COHORT_URL, ADAPTY_COUNT_METRIC_KEY, ADAPTY_FUNNEL_URL, COUNTRY_CODE, EXTERNAL_ID, chartMetric,
  cohortCents, countOf, decimalTextSchema, labelSchema, labelText, moneyUnits, normalizeLabel, parseAdaptyFunnelResponse,
  stampDay, type ChartSeries,
} from "./adapty.js";
import { callContext, failure, postAdapty, shapeError, type CallInput } from "./adapty-http.js";

export const ADAPTY_RETENTION_URL = "https://api-admin.adapty.io/api/v1/client-api/metrics/retention/";
/** Every insight read is one request. */
export const ADAPTY_INSIGHT_REQUESTS_PER_READ = 1;
/** The longest cohort range one curves read asks for (two years of monthly cohorts, the provider's forecast limit). */
export const ADAPTY_CURVES_MAX_RANGE_DAYS = 800;

const MAX_COHORT_SEGMENTS = 500;
const MAX_COHORT_VALUES = 1_000;
const MAX_SERIES = 400;
const MAX_STEPS = 200;
const MAX_EVENT_LABEL = 100;

/** Adapty's duration label of each plan type (the filter value and the series title). */
const DURATION_LABELS: Record<BusinessSubscriptionDuration, string> = {
  weekly: "Weekly",
  monthly: "Monthly",
  two_months: "2 months",
  three_months: "3 months",
  six_months: "6 months",
  annual: "Annual",
  lifetime: "Lifetime",
};
const DURATION_BY_LABEL = new Map(Object.entries(DURATION_LABELS).map(([duration, label]) => [normalizeLabel(label), duration as BusinessSubscriptionDuration]));

/** The plan type an Adapty duration label names, or null for a label this module does not know. */
export function adaptyDurationOf(label: string | null): BusinessSubscriptionDuration | null {
  return label === null ? null : DURATION_BY_LABEL.get(normalizeLabel(label)) ?? null;
}

const NO_DATA = "no data";
const EVENT_SEGMENTATION = { campaign: "attribution_campaign", country: "country", duration: "duration" } as const;

/** The filters that restrict a request to one segment. */
export function adaptySegmentFilters(segment: BusinessInsightSegment): Record<string, unknown> {
  switch (segment.kind) {
    case "all":
      return {};
    case "duration":
      return { duration: [DURATION_LABELS[segment.value as BusinessSubscriptionDuration]] };
    case "country":
      return { country: [segment.value] };
    case "keyword":
      return { attribution_creative: [segment.value] };
  }
}

function validSegment(segment: BusinessInsightSegment): boolean {
  switch (segment.kind) {
    case "all":
      return segment.value === "";
    case "duration":
      return (BUSINESS_SUBSCRIPTION_DURATIONS as readonly string[]).includes(segment.value);
    case "country":
      return /^[A-Z]{2}$/.test(segment.value);
    case "keyword":
      return EXTERNAL_ID.test(segment.value);
  }
}

/** The last install day of a cohort that starts on `start`. */
export function adaptyCohortEnd(unit: BusinessInsightCohortUnit, start: BusinessDay): BusinessDay {
  if (unit === "week") return addDays(start, 6);
  const [year, month] = start.split("-").map(Number) as [number, number];
  const next = month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
  return addDays(next, -1);
}

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

export function adaptyInsightBody(read: BusinessInsightRead): { url: string; body: Record<string, unknown> } {
  switch (read.read) {
    case "curves":
      return {
        url: ADAPTY_COHORT_URL,
        body: {
          filters: { date: [read.from, read.to], ...adaptySegmentFilters(read.segment) },
          period_unit: read.unit,
          period_type: "days",
          renewal_days: [...BUSINESS_CURVE_AGES],
          value_type: "absolute",
          value_field: "revenue",
          accounting_type: "net_revenue",
          prediction_months: 12,
          format: "json",
        },
      };
    case "retention":
      return {
        url: ADAPTY_RETENTION_URL,
        body: { filters: { date: [read.from, read.to], ...adaptySegmentFilters(read.segment) }, use_trial: read.withTrial, format: "json" },
      };
    case "events":
      return {
        url: ADAPTY_ANALYTICS_URL,
        body: {
          chart_id: read.event,
          filters: { date: [read.from, read.to] },
          period_unit: "day",
          segmentation: EVENT_SEGMENTATION[read.dimension],
          format: "json",
        },
      };
    case "keywordFunnel":
      return {
        url: ADAPTY_FUNNEL_URL,
        body: { filters: { date: [read.weekStart, read.to] }, show_value_as: "absolute", segmentation: "attribution_creative", format: "json" },
      };
  }
}

// ---------------------------------------------------------------------------
// Cohort curves and the provider's forecast
// ---------------------------------------------------------------------------

const curveValueSchema = z
  .object({
    period: z.number().int(),
    revenue_usd: decimalTextSchema.nullable().optional(),
    proceeds_usd: decimalTextSchema.nullable().optional(),
    net_revenue_usd: decimalTextSchema.nullable().optional(),
    subscribers: z.number().int().nonnegative().nullable().optional(),
    currently_active_period: z.boolean(),
  })
  .passthrough();
const curveSegmentSchema = z
  .object({
    segment_start_date: z.string().nullable().optional(),
    type: labelSchema,
    total_installs: z.number().int().nonnegative().nullable().optional(),
    total_paid_subscribers: z.number().int().nonnegative().nullable().optional(),
    total_net_revenue_usd: decimalTextSchema.nullable().optional(),
    predict: z.unknown().optional(),
    values: z.array(curveValueSchema).max(MAX_COHORT_VALUES),
  })
  .passthrough();
const curvesResponseSchema = z.object({ data: z.array(curveSegmentSchema).max(MAX_COHORT_SEGMENTS) }).passthrough();
const horizonValuesSchema = z.record(z.string(), decimalTextSchema.nullable()).nullable().optional();
const predictSchema = z
  .object({
    revenue: horizonValuesSchema,
    proceeds: horizonValuesSchema,
    after_tax: horizonValuesSchema,
    status: z.record(z.string(), z.number().int().nullable()).nullable().optional(),
  })
  .passthrough();

/** A forecast amount: never below zero (a refund-heavy cohort's realized net can dip a few cents under). */
function forecastCents(text: string): string {
  const units = moneyUnits(text);
  return unitsToCents(units < 0n ? 0n : units);
}

const CURVE_AGES: ReadonlySet<number> = new Set(BUSINESS_CURVE_AGES);

/** One cohort's forecast rows: the horizons whose status is 1 (shown) with all three amounts. Unreadable = none. */
function predictionRows(
  segment: z.infer<typeof curveSegmentSchema>,
  base: { segment: BusinessInsightSegment; unit: BusinessInsightCohortUnit; cohortStart: BusinessDay },
): BusinessCohortPredictionRow[] {
  const parsed = predictSchema.safeParse(segment.predict);
  if (!parsed.success) return [];
  const { revenue, proceeds, after_tax: net, status } = parsed.data;
  const rows: BusinessCohortPredictionRow[] = [];
  for (const horizon of BUSINESS_PREDICTION_HORIZONS) {
    if (status?.[`status_${horizon}`] !== 1) continue;
    const gross = revenue?.[`rev${horizon}`];
    const afterCommission = proceeds?.[`rev${horizon}`];
    const afterTax = net?.[`rev${horizon}`];
    if (gross == null || afterCommission == null || afterTax == null) continue;
    const ltv = net?.[`ltv${horizon}`];
    rows.push({
      ...base,
      horizonMonths: horizon,
      grossCents: forecastCents(gross),
      proceedsCents: forecastCents(afterCommission),
      netCents: forecastCents(afterTax),
      ltvNetCents: ltv == null ? null : forecastCents(ltv),
      paidSubscribers: segment.total_paid_subscribers ?? null,
      installs: segment.total_installs ?? null,
      realizedNetCents: segment.total_net_revenue_usd == null ? null : forecastCents(segment.total_net_revenue_usd),
    });
  }
  return rows;
}

/**
 * A curves answer → the cohorts' final ages (Adapty closed the period, and N full days passed after the cohort's last
 * install day by `asOfDay`) and the forecasts shown today. A cohort outside the read's range, a repeated cohort or a
 * repeated age is `response_shape`.
 */
export function parseAdaptyCurves(
  response: unknown,
  read: Extract<BusinessInsightRead, { read: "curves" }>,
  options: { asOfDay: BusinessDay; timeZone: string },
): { curves: BusinessCohortCurveRow[]; predictions: BusinessCohortPredictionRow[] } {
  const parsed = curvesResponseSchema.safeParse(response);
  if (!parsed.success) throw shapeError();
  const curves: BusinessCohortCurveRow[] = [];
  const predictions: BusinessCohortPredictionRow[] = [];
  const starts = new Set<BusinessDay>();
  for (const segment of parsed.data.data) {
    const type = labelText(segment.type);
    if (type !== null && normalizeLabel(type) === "total") continue;
    if (!segment.segment_start_date) throw shapeError();
    const cohortStart = stampDay(segment.segment_start_date, options.timeZone);
    if (cohortStart < read.from || cohortStart > read.to || starts.has(cohortStart)) throw shapeError();
    starts.add(cohortStart);
    const lastInstallDay = adaptyCohortEnd(read.unit, cohortStart);
    const base = { segment: read.segment, unit: read.unit, cohortStart };
    const periods = new Set<number>();
    for (const value of segment.values) {
      if (periods.has(value.period)) throw shapeError();
      periods.add(value.period);
      if (!CURVE_AGES.has(value.period) || value.currently_active_period || addDays(lastInstallDay, value.period) > options.asOfDay) continue;
      if (value.revenue_usd == null || value.proceeds_usd == null || value.net_revenue_usd == null) continue;
      curves.push({
        ...base,
        ageDays: value.period as BusinessCohortCurveRow["ageDays"],
        grossCents: cohortCents(value.revenue_usd),
        proceedsCents: cohortCents(value.proceeds_usd),
        netCents: cohortCents(value.net_revenue_usd),
        paidSubscribers: value.subscribers ?? null,
        installs: segment.total_installs ?? null,
      });
    }
    predictions.push(...predictionRows(segment, base));
  }
  return { curves, predictions };
}

// ---------------------------------------------------------------------------
// Retention of one cohort month
// ---------------------------------------------------------------------------

const retentionStepSchema = z
  .object({ title: labelSchema, value: z.number().int().nonnegative().nullable().optional() })
  .passthrough();
const retentionSeriesSchema = z
  .object({ type: labelSchema, title: labelSchema, values: z.array(retentionStepSchema).max(MAX_STEPS) })
  .passthrough();
const retentionResponseSchema = z.object({ data: z.array(retentionSeriesSchema).max(MAX_SERIES) }).passthrough();
const PERIOD_STEP = /^(\d{1,3})\s*period$/;

/** A retention step's number from its title: "Trial" 0, "Paid" 1, "N Period" N; null for a title this module does not know. */
function retentionStep(title: string | null): number | null {
  if (title === null) return null;
  const label = normalizeLabel(title);
  if (label === "trial") return 0;
  if (label === "paid") return 1;
  const match = PERIOD_STEP.exec(label);
  return match ? Number(match[1]) : null;
}

/**
 * One cohort month's retention answer (no split: one total series) → its steps up to the last one anybody reached, the
 * first payment always kept, 0 when absent (the read's marker, so the month is read once a week). An unknown step title,
 * a trial step without trials or a repeated step is `response_shape`; steps past `BUSINESS_RETENTION_MAX_STEP` are left out.
 */
export function parseAdaptyRetention(response: unknown, read: Extract<BusinessInsightRead, { read: "retention" }>): BusinessRetentionRow[] {
  const parsed = retentionResponseSchema.safeParse(response);
  if (!parsed.success) throw shapeError();
  // No series: nobody of the month paid (yet). The first payment's zero is the week's marker, so the month is not re-read daily.
  if (parsed.data.data.length === 0) return [{ segment: read.segment, cohortMonth: read.from, withTrial: read.withTrial, step: 1, subscribers: 0 }];
  const totals = parsed.data.data.filter((series) => {
    const type = labelText(series.type);
    return type !== null && normalizeLabel(type) === "total";
  });
  const series = totals.length === 1 ? totals[0] : parsed.data.data.length === 1 ? parsed.data.data[0] : undefined;
  if (!series || totals.length > 1) throw shapeError();
  const counts = new Map<number, number>();
  for (const item of series.values) {
    const step = retentionStep(labelText(item.title));
    if (step === null || (step === 0 && !read.withTrial) || counts.has(step)) throw shapeError();
    if (step > BUSINESS_RETENTION_MAX_STEP) continue;
    counts.set(step, item.value ?? 0);
  }
  if (!counts.has(1)) counts.set(1, 0);
  const reached = [...counts.entries()].filter(([step, value]) => value > 0 || step === 1).map(([step]) => step);
  const last = reached.length === 0 ? -1 : Math.max(...reached);
  const rows: BusinessRetentionRow[] = [];
  for (const [step, subscribers] of [...counts.entries()].sort((a, b) => a[0] - b[0])) {
    if (step > last) continue;
    rows.push({ segment: read.segment, cohortMonth: read.from, withTrial: read.withTrial, step, subscribers });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Grace-period and billing-issue entries per day
// ---------------------------------------------------------------------------

/** A series' value for its dimension: a campaign id or name, an ISO code, a plan type, "none", or null (left out). */
function eventValue(dimension: "campaign" | "country" | "duration", series: ChartSeries): string | null {
  const label = series.title ?? series.type;
  if (label !== null && normalizeLabel(label) === NO_DATA) return BUSINESS_INSIGHT_NONE;
  if (dimension === "country") return series.type !== null && COUNTRY_CODE.test(series.type) ? series.type.toUpperCase() : null;
  if (dimension === "duration") return adaptyDurationOf(label);
  if (label === null || label.length > MAX_EVENT_LABEL) return null;
  return normalizeLabel(label) === BUSINESS_INSIGHT_TOTAL || label === BUSINESS_INSIGHT_NONE ? null : label;
}

/**
 * An event read's answer → per day of the range the read's total (always, 0 kept: the day was read) and each series with
 * entries that day. A total missing from the answer is the sum of its series; two series of one value add up.
 */
export function parseAdaptyEvents(
  response: unknown,
  read: Extract<BusinessInsightRead, { read: "events" }>,
  options: { timeZone: string },
): BusinessSubscriptionEventRow[] {
  const metric = chartMetric(response, ADAPTY_COUNT_METRIC_KEY, { from: read.from, to: read.to }, options.timeZone);
  const byValue = new Map<string, Map<BusinessDay, number>>();
  let total: Map<BusinessDay, number> | null = null;
  const countsOf = (series: ChartSeries) => {
    const counts = new Map<BusinessDay, number>();
    for (const [day, text] of series.points) counts.set(day, Number(countOf(text)));
    return counts;
  };
  for (const series of metric.series) {
    if (series.total) {
      total = countsOf(series);
      continue;
    }
    const value = eventValue(read.dimension, series);
    if (value === null) continue;
    const into = byValue.get(value) ?? new Map<BusinessDay, number>();
    for (const [day, count] of countsOf(series)) into.set(day, (into.get(day) ?? 0) + count);
    byValue.set(value, into);
  }
  const rows: BusinessSubscriptionEventRow[] = [];
  const base = { event: read.event, dimension: read.dimension };
  for (let day = read.from; day <= read.to; day = addDays(day, 1)) {
    let sum = 0;
    for (const [value, counts] of byValue) {
      const count = counts.get(day) ?? 0;
      sum += count;
      if (count > 0) rows.push({ ...base, day, value, count });
    }
    rows.push({ ...base, day, value: BUSINESS_INSIGHT_TOTAL, count: total === null ? sum : total.get(day) ?? 0 });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The keyword funnel of one install week
// ---------------------------------------------------------------------------

/**
 * A keyword funnel answer → the week's total (always), each keyword id, and "none": the installs (and their trials, paid
 * and exits) without a keyword, which is the total minus the keywords (Apple's test id and labels that are not ids are left
 * out of the keywords, so they count as "none").
 */
export function parseAdaptyKeywordFunnel(response: unknown, read: Extract<BusinessInsightRead, { read: "keywordFunnel" }>): BusinessKeywordFunnelRow[] {
  const { campaigns: keywords, total } = parseAdaptyFunnelResponse(response);
  const row = (keyword: string, counts: { installs: number; trials: number; paid: number; trialBillingExits?: number; trialGraceExits?: number }): BusinessKeywordFunnelRow => ({
    weekStart: read.weekStart,
    keyword,
    installs: counts.installs,
    trials: counts.trials,
    paid: counts.paid,
    trialBillingExits: counts.trialBillingExits ?? 0,
    trialGraceExits: counts.trialGraceExits ?? 0,
  });
  const totalRow = row(BUSINESS_INSIGHT_TOTAL, total ?? { installs: 0, trials: 0, paid: 0 });
  const rows = keywords.map((keyword) => row(keyword.campaignKey, keyword));
  const rest = (pick: (r: BusinessKeywordFunnelRow) => number) => Math.max(0, pick(totalRow) - rows.reduce((sum, r) => sum + pick(r), 0));
  const none = row(BUSINESS_INSIGHT_NONE, {
    installs: rest((r) => r.installs),
    trials: rest((r) => r.trials),
    paid: rest((r) => r.paid),
    trialBillingExits: rest((r) => r.trialBillingExits),
    trialGraceExits: rest((r) => r.trialGraceExits),
  });
  return [totalRow, ...rows, ...(none.installs > 0 || none.trials > 0 || none.paid > 0 ? [none] : [])];
}

// ---------------------------------------------------------------------------
// One read
// ---------------------------------------------------------------------------

/** A read the module would never send (a day out of order, a range too long, an unknown segment) is `bad_request`. */
function assertReadable(read: BusinessInsightRead): void {
  const days = read.read === "keywordFunnel" ? [read.weekStart, read.to] : [read.from, read.to];
  if (!days.every(isBusinessDay) || days[0]! > days[1]!) throw failure("bad_request");
  switch (read.read) {
    case "curves":
      if (!validSegment(read.segment) || addDays(read.from, ADAPTY_CURVES_MAX_RANGE_DAYS) < read.to) throw failure("bad_request");
      return;
    case "retention":
      // One cohort month: from its 1st to its last day, or to an earlier day while the month is still running.
      if (!validSegment(read.segment) || !read.from.endsWith("-01") || read.to > adaptyCohortEnd("month", read.from)) throw failure("bad_request");
      return;
    case "events":
      if (!(BUSINESS_SUBSCRIPTION_EVENT_KINDS as readonly string[]).includes(read.event) || !(read.dimension in EVENT_SEGMENTATION)) throw failure("bad_request");
      if (addDays(read.from, BUSINESS_PULL_MAX_WINDOW_DAYS - 1) < read.to) throw failure("bad_request");
      return;
    case "keywordFunnel":
      if (addDays(read.weekStart, 6) < read.to) throw failure("bad_request");
      return;
  }
}

/** One insight read: one request, parsed into the rows the read writes (the other kinds stay empty). */
export async function pullAdaptyInsight(input: CallInput & { read: BusinessInsightRead; asOfDay: BusinessDay }): Promise<BusinessInsightRows> {
  const { read } = input;
  assertReadable(read);
  if (!isBusinessDay(input.asOfDay)) throw failure("bad_request");
  const { url, body } = adaptyInsightBody(read);
  const response = await postAdapty(callContext(input), url, body);
  const rows = emptyBusinessInsightRows();
  switch (read.read) {
    case "curves":
      Object.assign(rows, parseAdaptyCurves(response, read, { asOfDay: input.asOfDay, timeZone: input.timeZone }));
      break;
    case "retention":
      rows.retention = parseAdaptyRetention(response, read);
      break;
    case "events":
      rows.events = parseAdaptyEvents(response, read, { timeZone: input.timeZone });
      break;
    case "keywordFunnel":
      rows.keywordFunnel = parseAdaptyKeywordFunnel(response, read);
      break;
  }
  return rows;
}
