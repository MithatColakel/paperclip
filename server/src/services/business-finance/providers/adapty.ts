/**
 * Fork (finance): the Adapty protocol of the server pull (doc/business-finance.md §8.8).
 *
 * Owns everything Adapty-specific: the request bodies, the `Api-Key` and `Adapty-Tz` headers, the process-wide
 * request spacing, the bounded body read, parsing and error classification. It returns normalized rows; shared
 * code never sees an Adapty payload (rules/module-boundaries.mdc).
 *
 * Two parts live next to it and are re-exported here, so importers keep using this file: the transport (request
 * spacing, the POST with its timeouts and retry, the bounded body read, error classification) in `adapty-http.ts`,
 * and the store tax and commission arithmetic in `adapty-tax.ts` (split to stay under 1,000 lines,
 * rules/pull-request-review.mdc).
 *
 * The protocol facts were measured in the account by Phase 0 part A (2026-11-28) and are binding here:
 * - Money charts (`revenue`, `refund_money`) answer in `data.revenue` (customer price with tax), `data.proceeds`
 *   (after the store commission) and `data.net_revenue` (after commission and tax), in USD, with refunds already
 *   deducted on the refund day (a day can be negative). Count charts answer in `data.common`.
 * - A metric's `data` is a list of series `{ type, title, values: [{ x, y }] }`; `x` is the local start of the day
 *   with its offset (`2026-11-01T00:00:00+0300` under `Adapty-Tz: Europe/Istanbul`). A segmented chart has one
 *   series per segment next to `type: "total"`; country series carry the upper-case ISO code as `type`.
 * - There is no tax or commission field: per country, tax = revenue × (1 − net_revenue ÷ proceeds) and
 *   commission = revenue − tax − net_revenue; a day's tax is the sum over its countries.
 * - New vs renewal is `segmentation: "period"` (Activation vs Renewal 1 … Renewals 6+), ads vs without ads is
 *   `attribution_status` (non_organic vs organic + "No Data"); there is no period filter.
 * - `subscriptions_active`'s top-level `value` is the last day. The cohort endpoint returns `revenue_usd`,
 *   `proceeds_usd` and `net_revenue_usd` whatever `accounting_type` says; a day-N value is final N full days after
 *   the install day. Campaign-level steps come from the funnel endpoint.
 * Only the point's number key is not named in the Phase 0 record: `y` is read, and `value` when `y` is absent.
 *
 * Hygiene: the key travels only in the Authorization header of a POST with `redirect: "error"`; URLs, headers and
 * bodies are never logged, stored or put in an error (errors carry a mapped code only).
 */
import { z } from "zod";
import {
  BUSINESS_RETURN_AGES, BUSINESS_SCREEN_FILTERS, adaptyFieldMappingSchema, addDays, businessDayStartUtc, isBusinessDay,
  resolveAdaptyFieldMapping, unitsToCents, usdToUnits, type AdaptyFieldMapping, type BusinessAcquisition,
  type BusinessDay, type BusinessLedgerCategory, type BusinessMeasureMetric, type BusinessScreenFilter,
  type BusinessSubscriptionKind, type NormalizedBusinessBatch,
} from "@paperclipai/shared";
import {
  BUSINESS_PULL_MAX_WINDOW_DAYS, type BusinessPullFetcher, type BusinessPullProvider, type BusinessPullWindowInput,
} from "../pull-schedule.js";
import {
  ADAPTY_MIN_INTERVAL_MS, callContext, failure, postAdapty, shapeError, type AdaptyClaimState,
  type AdaptyRequestSpacer, type CallInput,
} from "./adapty-http.js";
import {
  CELL_TOLERANCE, CENT, adaptyStoreTaxUnits, splitAdaptyDay, type AdaptyLedgerCell, type AdaptyMoney,
} from "./adapty-tax.js";
// Public through this file: the transport (adapty-http.ts) and the store tax and commission arithmetic (adapty-tax.ts).
export {
  ADAPTY_MAX_BODY_BYTES, ADAPTY_MIN_INTERVAL_MS, ADAPTY_RATE_LIMIT_WAIT_MS, ADAPTY_REQUEST_TIMEOUT_MS,
  ADAPTY_SHORT_RETRY_AFTER_MS, createAdaptyRequestSpacer, parseRetryAfterMs, type AdaptyClaimState,
  type AdaptyRequestSpacer,
} from "./adapty-http.js";
export {
  adaptyStoreTaxUnits, deriveAdaptyCountryDeductions, splitAdaptyDay, type AdaptyCellLines, type AdaptyLedgerCell,
  type AdaptyMoney,
} from "./adapty-tax.js";

const ADAPTY_METRICS_URL = "https://api-admin.adapty.io/api/v1/client-api/metrics/";
export const ADAPTY_ANALYTICS_URL = `${ADAPTY_METRICS_URL}analytics/`;
export const ADAPTY_COHORT_URL = `${ADAPTY_METRICS_URL}cohort/`;
export const ADAPTY_FUNNEL_URL = `${ADAPTY_METRICS_URL}funnel/`;

/** Count charts carry their numbers under `data.common`. */
export const ADAPTY_COUNT_METRIC_KEY = "common";
/** Apple's test campaign id; Adapty lists it with installs only. Never a real campaign. */
export const ADAPTY_APPLE_TEST_CAMPAIGN_ID = "1234567890";

/**
 * §8.8.2: the requests of one phase-1a pull window, in the order they are sent. The money charts come three times
 * (by country for the exact store tax, by period for new vs renewal, by period with the ads filter for ads vs
 * without ads); refunds twice; then one request per count chart.
 */
export const ADAPTY_WINDOW_REQUESTS = [
  "revenue_by_country",
  "revenue_by_period",
  "revenue_by_period_ads",
  "refunds_by_period",
  "refunds_by_period_ads",
  "new_subscribers_by_acquisition",
  "active_subscribers",
  "expired_subscribers",
  "trials_started",
  "refund_events",
] as const;
/** 10. At the pull service's 60-request claim budget a claim covers six windows (the regular one and five backfill chunks). */
export const ADAPTY_REQUESTS_PER_WINDOW: number = ADAPTY_WINDOW_REQUESTS.length;
/** Wall time of one window is at least this long at the process-wide spacing (10 × 550 ms). */
export const ADAPTY_WINDOW_MIN_MS = ADAPTY_REQUESTS_PER_WINDOW * ADAPTY_MIN_INTERVAL_MS;
/** "Dene": the day's revenue and the day's refunds (customers paid needs both). */
export const ADAPTY_TEST_READ_REQUESTS = 2;
/** Phase 2: the cohort call has no segmentation, so one request per campaign and install range. */
export const ADAPTY_COHORT_REQUESTS_PER_CAMPAIGN = 1;
/** Phase 2: one funnel request covers every campaign of one install range (`segmentation: "attribution_campaign"`). */
export const ADAPTY_FUNNEL_REQUESTS_PER_RANGE = 1;

const MAX_SERIES = 400;
const MAX_POINTS = 400;
const MAX_COHORT_SEGMENTS = 500;
const MAX_COHORT_VALUES = 1_000;
const MAX_FUNNEL_STEPS = 50;
/** The batch writer's campaign id pattern (doc §6.6.5). */
export const EXTERNAL_ID = /^[A-Za-z0-9._:-]{1,64}$/;
export const COUNTRY_CODE = /^[A-Za-z]{2}$/;

// ---------------------------------------------------------------------------
// §8.8.3 Mapping and §8.8.2 request bodies
// ---------------------------------------------------------------------------

type DayWindow = { from: BusinessDay; to: BusinessDay };

/** The source's mapping with the defaults applied; a stored mapping that no longer parses is a shape problem. */
export function adaptyMappingOf(fieldMapping: unknown): AdaptyFieldMapping {
  const parsed = adaptyFieldMappingSchema.safeParse(fieldMapping ?? {});
  if (!parsed.success) throw shapeError();
  return resolveAdaptyFieldMapping(parsed.data);
}

/** Requests one phase-1a window costs: always `ADAPTY_REQUESTS_PER_WINDOW`, whatever its length. */
export function adaptyRequestsForWindow(fieldMapping: unknown, _window: DayWindow): number {
  adaptyMappingOf(fieldMapping);
  return ADAPTY_REQUESTS_PER_WINDOW;
}

/** Chunk size for `pullWindows`: every series answers a whole window, so the ingest limit (31 days) is the only cap. */
export function adaptyMaxWindowDays(fieldMapping: unknown): number {
  adaptyMappingOf(fieldMapping);
  return BUSINESS_PULL_MAX_WINDOW_DAYS;
}

export interface AdaptyAnalyticsRequest {
  chart: string;
  from: BusinessDay;
  to: BusinessDay;
  segmentation?: string;
  /** Restrict to ad-attributed purchases: `filters[<acquisition.dimension>] = <acquisition.adLabels>`. */
  ads?: boolean;
}

/** One analytics body (§8.8.1): one chart, `filters.date` (required), daily periods, JSON. */
export function adaptyAnalyticsBody(mapping: AdaptyFieldMapping, request: AdaptyAnalyticsRequest): Record<string, unknown> {
  const filters: Record<string, unknown> = { date: [request.from, request.to] };
  if (request.ads) filters[mapping.acquisition.dimension] = [...mapping.acquisition.adLabels];
  return {
    chart_id: request.chart,
    filters,
    period_unit: "day",
    ...(request.segmentation ? { segmentation: request.segmentation } : {}),
    format: "json",
  };
}

export interface AdaptyCohortRequest {
  /** Install days of the cohorts (Adapty-Tz days). */
  installFrom: BusinessDay;
  installTo: BusinessDay;
  /**
   * The Apple Ads campaign id Adapty carries in `attribution_campaign` (`business_campaigns.attribution_key`). Fork
   * (finance) phase 3: null = no campaign filter, every install of the app (scope `all` rows, the product's multiplier).
   */
  attributionCampaign: string | null;
  /** Upper-case ISO code; phase 2's `cohortCountrySplit`. */
  country?: string;
  /** `renewal_days`; the return ages by default. */
  ages?: readonly number[];
}

/** One cohort body per campaign (the cohort call has no segmentation). */
export function adaptyCohortBody(request: AdaptyCohortRequest): Record<string, unknown> {
  const filters: Record<string, unknown> = { date: [request.installFrom, request.installTo] };
  // Fork (finance) phase 3: without a campaign the cohort covers every install of the app (scope `all`).
  if (request.attributionCampaign !== null) filters.attribution_campaign = [request.attributionCampaign];
  if (request.country !== undefined) filters.country = [request.country.toUpperCase()];
  return {
    filters,
    period_unit: "day",
    period_type: "days",
    renewal_days: [...(request.ages ?? BUSINESS_RETURN_AGES)],
    value_type: "absolute",
    value_field: "revenue",
    accounting_type: "net_revenue",
    format: "json",
  };
}

/** One funnel body: installs → trials → paid per campaign for one install range. */
export function adaptyFunnelBody(request: { installFrom: BusinessDay; installTo: BusinessDay }): Record<string, unknown> {
  return {
    filters: { date: [request.installFrom, request.installTo] },
    show_value_as: "absolute",
    segmentation: "attribution_campaign",
    format: "json",
  };
}

// ---------------------------------------------------------------------------
// §8.8.4 Parsing: the shapes Phase 0 recorded; anything else is `response_shape`
// ---------------------------------------------------------------------------

export const decimalTextSchema = z
  .union([z.number().finite(), z.string().trim().regex(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/)])
  .transform((value) => String(value));
export const labelSchema = z.union([z.string(), z.number().finite()]).nullable().optional();
const analyticsResponseSchema = z.object({ data: z.record(z.string(), z.unknown()) }).passthrough();
const metricSchema = z.object({ value: decimalTextSchema.nullable().optional(), data: z.array(z.unknown()).max(MAX_SERIES) }).passthrough();
const seriesSchema = z.object({ type: labelSchema, title: labelSchema, values: z.array(z.unknown()).max(MAX_POINTS) }).passthrough();
const pointSchema = z.object({ x: z.string(), y: decimalTextSchema.nullable().optional(), value: decimalTextSchema.nullable().optional() }).passthrough();

export interface ChartSeries {
  type: string | null;
  title: string | null;
  total: boolean;
  /** Day → decimal text; a null point ("no value") is left out. */
  points: Map<BusinessDay, string>;
}
export interface ChartMetric {
  value: string | null;
  series: ChartSeries[];
}

export function labelText(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text === "" ? null : text;
}
export function normalizeLabel(label: string): string {
  return label.trim().toLowerCase();
}

const STAMP = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

/**
 * The finance day a point or cohort names. A date, or the day's local midnight: with an offset, the instant must be
 * the start of that day in the finance time zone, so an answer grouped in another zone (the header ignored) never
 * lands on the wrong days.
 */
export function stampDay(raw: string, timeZone: string): BusinessDay {
  const match = STAMP.exec(raw.trim());
  if (!match) throw shapeError();
  const day = `${match[1]}-${match[2]}-${match[3]}`;
  if (!isBusinessDay(day)) throw shapeError();
  if (match[4] === undefined) return day;
  if (match[4] !== "00" || match[5] !== "00" || (match[6] ?? "00") !== "00" || /[1-9]/.test(match[7] ?? "")) throw shapeError();
  const offset = match[8];
  if (offset === undefined) return day;
  let minutes = 0;
  if (offset !== "Z") {
    const digits = offset.replace(":", "");
    minutes = (Number(digits.slice(1, 3)) * 60 + Number(digits.slice(3, 5))) * (digits.startsWith("-") ? -1 : 1);
  }
  const instant = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) - minutes * 60_000;
  if (instant !== businessDayStartUtc(day, timeZone).getTime()) throw shapeError();
  return day;
}

function seriesPoints(raw: readonly unknown[], window: DayWindow, timeZone: string): Map<BusinessDay, string> {
  const out = new Map<BusinessDay, string>();
  for (const item of raw) {
    const point = pointSchema.safeParse(item);
    if (!point.success) throw shapeError();
    const number = point.data.y !== undefined ? point.data.y : point.data.value;
    if (number === undefined) throw shapeError();
    const day = stampDay(point.data.x, timeZone);
    if (day < window.from || day > window.to || out.has(day)) throw shapeError();
    if (number !== null) out.set(day, number);
  }
  return out;
}

/** One metric object of an analytics answer (`data.<key>`) with its series. */
export function chartMetric(response: unknown, key: string, window: DayWindow, timeZone: string): ChartMetric {
  const parsed = analyticsResponseSchema.safeParse(response);
  if (!parsed.success) throw shapeError();
  const metric = metricSchema.safeParse(parsed.data.data[key]);
  if (!metric.success) throw shapeError();
  let totals = 0;
  const series = metric.data.data.map((raw): ChartSeries => {
    const item = seriesSchema.safeParse(raw);
    if (!item.success) throw shapeError();
    const type = labelText(item.data.type);
    const title = labelText(item.data.title);
    const total = type !== null && normalizeLabel(type) === "total";
    if (total) totals += 1;
    return { type, title, total, points: seriesPoints(item.data.values, window, timeZone) };
  });
  if (totals > 1) throw shapeError();
  return { value: metric.data.value ?? null, series };
}

/** The one series of an unsegmented chart (or its total); an empty list is a chart without data. */
function onlySeries(metric: ChartMetric): ChartSeries | null {
  if (metric.series.length === 0) return null;
  if (metric.series.length === 1) return metric.series[0]!;
  const totals = metric.series.filter((series) => series.total);
  if (totals.length === 1) return totals[0]!;
  throw shapeError();
}

/** A series matches a label list by its `title` or its `type` (case-insensitive). */
function matchesLabel(series: ChartSeries, labels: readonly string[]): boolean {
  const wanted = new Set(labels.map(normalizeLabel));
  return [series.title, series.type].some((label) => label !== null && wanted.has(normalizeLabel(label)));
}

type Kind = BusinessSubscriptionKind | "unknown";
const KIND_ORDER: readonly Kind[] = ["new", "renewal", "unknown"];

function kindOf(series: ChartSeries, mapping: AdaptyFieldMapping): Kind {
  const isNew = matchesLabel(series, mapping.period.newLabels);
  const isRenewal = matchesLabel(series, mapping.period.renewalLabels);
  if (isNew && isRenewal) throw shapeError();
  if (isNew) return "new";
  if (isRenewal) return "renewal";
  return mapping.period.otherLabelsAre;
}

function acquisitionOf(series: ChartSeries, mapping: AdaptyFieldMapping): BusinessAcquisition {
  const ad = matchesLabel(series, mapping.acquisition.adLabels);
  const organic = matchesLabel(series, mapping.acquisition.organicLabels);
  if (ad && organic) throw shapeError();
  return ad ? "ad" : organic ? "organic" : "unknown";
}

/** Country series carry the ISO code as `type` (upper-cased here); any other segment is a bucket of its own. */
function countryKeyOf(series: ChartSeries): string {
  if (series.type !== null && COUNTRY_CODE.test(series.type)) return series.type.toUpperCase();
  return `~${normalizeLabel(series.title ?? series.type ?? "")}`;
}

/** USD decimal text → money units (10⁻⁷ cent). Money may be negative (a refund-heavy day). */
export function moneyUnits(text: string): bigint {
  try {
    return usdToUnits(text);
  } catch {
    throw shapeError();
  }
}
/** A count must be whole and non-negative. */
export function countOf(text: string): bigint {
  const match = /^(\d{1,15})(?:\.0+)?$/.exec(text);
  if (!match) throw shapeError();
  return BigInt(match[1]!);
}

const zeroMoney = (): AdaptyMoney => ({ gross: 0n, proceeds: 0n, net: 0n });
const moneyMinus = (a: AdaptyMoney, b: AdaptyMoney): AdaptyMoney => ({ gross: a.gross - b.gross, proceeds: a.proceeds - b.proceeds, net: a.net - b.net });
const moneyPlus = (a: AdaptyMoney, b: AdaptyMoney): AdaptyMoney => ({ gross: a.gross + b.gross, proceeds: a.proceeds + b.proceeds, net: a.net + b.net });
const MONEY_FIELDS = [
  ["gross", "gross"],
  ["proceeds", "afterCommission"],
  ["net", "afterCommissionAndTax"],
] as const satisfies ReadonlyArray<readonly [keyof AdaptyMoney, keyof AdaptyFieldMapping["moneyFields"]]>;

interface SegmentedMoney<K extends string> {
  segments: Map<K, Map<BusinessDay, AdaptyMoney>>;
  total: Map<BusinessDay, AdaptyMoney> | null;
  seriesCount: number;
}

/** A money chart's three metrics, joined per segment key (several series may share a key, unless `unique`). */
function segmentedMoney<K extends string>(
  response: unknown,
  mapping: AdaptyFieldMapping,
  window: DayWindow,
  timeZone: string,
  keyOf: (series: ChartSeries) => K,
  unique: boolean,
): SegmentedMoney<K> {
  const segments = new Map<K, Map<BusinessDay, AdaptyMoney>>();
  let total: Map<BusinessDay, AdaptyMoney> | null = null;
  let seriesCount = 0;
  for (const [field, mappingKey] of MONEY_FIELDS) {
    const metric = chartMetric(response, mapping.moneyFields[mappingKey], window, timeZone);
    const seen = new Set<K>();
    for (const series of metric.series) {
      let target: Map<BusinessDay, AdaptyMoney>;
      if (series.total) {
        total ??= new Map();
        target = total;
      } else {
        const key = keyOf(series);
        if (unique && seen.has(key)) throw shapeError();
        seen.add(key);
        target = segments.get(key) ?? new Map();
        segments.set(key, target);
        if (field === "gross") seriesCount += 1;
      }
      for (const [day, text] of series.points) {
        const money = target.get(day) ?? zeroMoney();
        money[field] += moneyUnits(text);
        target.set(day, money);
      }
    }
  }
  return { segments, total, seriesCount };
}

/** `refund_money` by period: the refunded customer price per kind and day (positive amounts). */
function refundsByKind(response: unknown, mapping: AdaptyFieldMapping, window: DayWindow, timeZone: string): Map<Kind, Map<BusinessDay, bigint>> {
  const out = new Map<Kind, Map<BusinessDay, bigint>>();
  for (const series of chartMetric(response, mapping.moneyFields.gross, window, timeZone).series) {
    if (series.total) continue;
    const kind = kindOf(series, mapping);
    const byDay = out.get(kind) ?? new Map<BusinessDay, bigint>();
    for (const [day, text] of series.points) {
      const units = moneyUnits(text);
      if (units < 0n) throw shapeError();
      byDay.set(day, (byDay.get(day) ?? 0n) + units);
    }
    out.set(kind, byDay);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The window pull
// ---------------------------------------------------------------------------

type LedgerRow = NormalizedBusinessBatch["ledger"][number];
type MeasureRow = NormalizedBusinessBatch["measures"][number];

function windowDays(window: DayWindow): BusinessDay[] {
  const days: BusinessDay[] = [];
  for (let day = window.from; day <= window.to; day = addDays(day, 1)) days.push(day);
  return days;
}

const ACQUISITION_ORDER: readonly BusinessAcquisition[] = ["ad", "organic", "unknown"];
type CellAmount = "customersPaid" | "storeTax" | "refunds" | "storeCommission";
const LEDGER_LINES: ReadonlyArray<readonly [BusinessLedgerCategory, CellAmount, 1n | -1n]> = [
  ["customers_paid", "customersPaid", 1n],
  ["store_tax", "storeTax", -1n],
  ["refunds", "refunds", -1n],
  ["store_commission", "storeCommission", -1n],
];

/** Mapping sanity over the window: |net| ≤ |proceeds| ≤ |revenue| when the three agree in sign (swapped fields fail). */
function assertMoneyOrder(total: AdaptyMoney, tolerance: bigint): void {
  const values = [total.gross, total.proceeds, total.net];
  const sign = values.every((value) => value >= 0n) ? 1n : values.every((value) => value <= 0n) ? -1n : 0n;
  if (sign === 0n) return;
  const [gross, proceeds, net] = values.map((value) => value * sign) as [bigint, bigint, bigint];
  if (proceeds > gross + tolerance || net > proceeds + tolerance) throw shapeError();
}

interface WindowCharts {
  days: BusinessDay[];
  countries: SegmentedMoney<string>;
  periodAll: SegmentedMoney<Kind>;
  periodAds: SegmentedMoney<Kind>;
  refundsAll: Map<Kind, Map<BusinessDay, bigint>>;
  refundsAds: Map<Kind, Map<BusinessDay, bigint>>;
}

/** §8.8.2 ledger rows of a window: day × kind × acquisition, the store tax derived per country. */
function windowLedger(charts: WindowCharts): LedgerRow[] {
  // Two segmentations of the same day may drift by half a cent per series they sum.
  const tolerance = CENT * BigInt(2 + charts.countries.seriesCount + charts.periodAll.seriesCount);
  const rows: LedgerRow[] = [];
  let windowMoney = zeroMoney();
  for (const day of charts.days) {
    // The exact store tax of the day: the per-country derivation summed (a bucket the countries miss is its own).
    let dayTax = 0n;
    let countrySum = zeroMoney();
    for (const byDay of charts.countries.segments.values()) {
      const money = byDay.get(day);
      if (!money) continue;
      dayTax += adaptyStoreTaxUnits(money);
      countrySum = moneyPlus(countrySum, money);
    }
    let dayMoney = countrySum;
    const reported = charts.countries.total?.get(day);
    if (reported) {
      const rest = moneyMinus(reported, countrySum);
      if ([rest.gross, rest.proceeds, rest.net].some((value) => value > tolerance || value < -tolerance)) dayTax += adaptyStoreTaxUnits(rest);
      dayMoney = reported;
    }
    windowMoney = moneyPlus(windowMoney, dayMoney);

    // Cells: ads from the filtered chart, without ads = all − ads (organic plus "No Data").
    const kinds = new Set<Kind>();
    for (const map of [charts.periodAll.segments, charts.periodAds.segments, charts.refundsAll, charts.refundsAds]) {
      for (const [kind, byDay] of map) if (byDay.has(day)) kinds.add(kind);
    }
    const cells: AdaptyLedgerCell[] = [];
    let periodSum = zeroMoney();
    for (const kind of KIND_ORDER) {
      if (!kinds.has(kind)) continue;
      const all = charts.periodAll.segments.get(kind)?.get(day) ?? zeroMoney();
      const ads = charts.periodAds.segments.get(kind)?.get(day) ?? zeroMoney();
      const refundsAll = charts.refundsAll.get(kind)?.get(day) ?? 0n;
      const refundsAds = charts.refundsAds.get(kind)?.get(day) ?? 0n;
      let refundsOrganic = refundsAll - refundsAds;
      if (refundsOrganic < 0n) {
        if (refundsOrganic < -CELL_TOLERANCE) throw shapeError();
        refundsOrganic = 0n;
      }
      const cellKind = kind === "unknown" ? null : kind;
      cells.push({ kind: cellKind, acquisition: "ad", ...ads, refunds: refundsAds });
      cells.push({ kind: cellKind, acquisition: "organic", ...moneyMinus(all, ads), refunds: refundsOrganic });
      periodSum = moneyPlus(periodSum, all);
    }
    // Revenue the period split does not carry (for example a purchase outside every period): its own unknown cell.
    const rest = moneyMinus(dayMoney, periodSum);
    if ([rest.gross, rest.proceeds, rest.net].some((value) => value > tolerance || value < -tolerance)) {
      cells.push({ kind: null, acquisition: "unknown", ...rest, refunds: 0n });
    }

    for (const lines of splitAdaptyDay(cells, dayTax, CELL_TOLERANCE)) {
      for (const [category, field, sign] of LEDGER_LINES) {
        const units = lines[field];
        if (units === 0n) continue;
        rows.push({
          day,
          category,
          amountCents: unitsToCents(units * sign),
          ...(lines.kind === null ? {} : { subscriptionKind: lines.kind }),
          acquisition: lines.acquisition,
        });
      }
    }
  }
  assertMoneyOrder(windowMoney, tolerance);
  return rows;
}

/** The single series of a count chart (`data.common`): day → count, with the top-level `value`. */
function countChart(response: unknown, window: DayWindow, timeZone: string): { value: string | null; daily: Map<BusinessDay, bigint> } {
  const metric = chartMetric(response, ADAPTY_COUNT_METRIC_KEY, window, timeZone);
  const series = onlySeries(metric);
  const daily = new Map<BusinessDay, bigint>();
  for (const [day, text] of series?.points ?? []) daily.set(day, countOf(text));
  return { value: metric.value, daily };
}

/** Count charts of phase 1a besides new subscribers, and the measure each fills. */
const COUNT_CHARTS: ReadonlyArray<{ chart: string; metric: BusinessMeasureMetric; snapshot: boolean }> = [
  { chart: "subscriptions_active", metric: "active_paid_subscribers", snapshot: true },
  { chart: "subscriptions_expired", metric: "expired_subscribers", snapshot: false },
  { chart: "trials_new", metric: "trials_started", snapshot: false },
  { chart: "refund_events", metric: "refund_count", snapshot: false },
];

export interface AdaptyWindowInput extends Omit<BusinessPullWindowInput, "claimState"> {
  claimState?: object;
  spacer?: AdaptyRequestSpacer;
}

/** Pull one window (§8.8.2 phase 1a: `ADAPTY_REQUESTS_PER_WINDOW` requests) and return it as a normalized batch. */
export async function pullAdaptyWindow(input: AdaptyWindowInput): Promise<NormalizedBusinessBatch> {
  const mapping = adaptyMappingOf(input.fieldMapping);
  const window = input.window;
  if (!isBusinessDay(window.from) || !isBusinessDay(window.to) || window.from > window.to) throw failure("bad_request");
  const ctx = callContext(input);
  const analytics = (request: Omit<AdaptyAnalyticsRequest, "from" | "to">) =>
    postAdapty(ctx, ADAPTY_ANALYTICS_URL, adaptyAnalyticsBody(mapping, { ...request, from: window.from, to: window.to }));
  const zone = input.timeZone;
  const byKind = (series: ChartSeries) => kindOf(series, mapping);

  const countries = segmentedMoney(await analytics({ chart: "revenue", segmentation: "country" }), mapping, window, zone, countryKeyOf, true);
  const periodAll = segmentedMoney(await analytics({ chart: "revenue", segmentation: "period" }), mapping, window, zone, byKind, false);
  const periodAds = segmentedMoney(await analytics({ chart: "revenue", segmentation: "period", ads: true }), mapping, window, zone, byKind, false);
  const refundsAll = refundsByKind(await analytics({ chart: "refund_money", segmentation: "period" }), mapping, window, zone);
  const refundsAds = refundsByKind(await analytics({ chart: "refund_money", segmentation: "period", ads: true }), mapping, window, zone);
  const ledger = windowLedger({ days: windowDays(window), countries, periodAll, periodAds, refundsAll, refundsAds });

  const measures: MeasureRow[] = [];
  // New paid subscribers by acquisition: ads = non_organic, without ads = organic + "No Data", other labels unknown.
  const newResponse = await analytics({ chart: "subscriptions_new", segmentation: mapping.acquisition.dimension });
  const gained = new Map<BusinessDay, Map<BusinessAcquisition, bigint>>();
  for (const series of chartMetric(newResponse, ADAPTY_COUNT_METRIC_KEY, window, zone).series) {
    if (series.total) continue;
    const acquisition = acquisitionOf(series, mapping);
    for (const [day, text] of series.points) {
      const byAcquisition = gained.get(day) ?? new Map<BusinessAcquisition, bigint>();
      byAcquisition.set(acquisition, (byAcquisition.get(acquisition) ?? 0n) + countOf(text));
      gained.set(day, byAcquisition);
    }
  }
  for (const day of windowDays(window)) {
    for (const acquisition of ACQUISITION_ORDER) {
      const count = gained.get(day)?.get(acquisition) ?? 0n;
      if (count > 0n) measures.push({ day, metric: "new_paid_subscribers", value: count.toString(), acquisition });
    }
  }
  // Count charts. The active-subscriber snapshot keeps its zeros (0 active subscribers is a fact) and is never summed:
  // its top-level `value` is the last day, which the series must agree with.
  for (const { chart, metric, snapshot } of COUNT_CHARTS) {
    const { value, daily } = countChart(await analytics({ chart }), window, zone);
    if (snapshot && value !== null && daily.has(window.to) && countOf(value) !== daily.get(window.to)) throw shapeError();
    for (const day of windowDays(window)) {
      const count = daily.get(day);
      if (count === undefined || (count === 0n && !snapshot)) continue;
      measures.push({ day, metric, value: count.toString() });
    }
  }

  return {
    batchKey: input.batchKey,
    window: { from: window.from, to: window.to },
    currency: "USD",
    providerTimeZone: null,
    ledger,
    measures,
    campaigns: [],
    cohorts: [],
  };
}

// ---------------------------------------------------------------------------
// §8.8.7 "Dene"
// ---------------------------------------------------------------------------

export interface AdaptyDayTotals {
  day: BusinessDay;
  /** Customers paid: revenue + refunded customer price (before refunds). */
  customersPaidCents: string;
  /** After store commission, net of refunds (may be negative on a refund-heavy day). */
  proceedsCents: string;
  /** After store commission and taxes, net of refunds ("elinize geçen"). */
  netCents: string;
}

/** A metric's top-level `value` in money units; a missing metric is a shape problem, a null value is 0. */
function metricTotalUnits(response: unknown, key: string, day: BusinessDay, timeZone: string): bigint {
  const value = chartMetric(response, key, { from: day, to: day }, timeZone).value;
  return value === null ? 0n : moneyUnits(value);
}

/**
 * The owner's "Dene" (§8.8.7, §6.2.5 `POST /sources/:id/test`): yesterday's revenue and refunds, two unsegmented
 * requests (`ADAPTY_TEST_READ_REQUESTS`), so the three figures mean what the ledger will show. Throws
 * `BusinessPullError` with a mapped code; the caller turns it into `{ ok: false, code, message }`. Shares the
 * process-wide spacer with the pull.
 */
export async function readAdaptyDayTotals(input: {
  apiKey: string;
  timeZone: string;
  day: BusinessDay;
  fieldMapping?: unknown;
  signal?: AbortSignal;
  fetcher?: BusinessPullFetcher;
  spacer?: AdaptyRequestSpacer;
}): Promise<AdaptyDayTotals> {
  const mapping = adaptyMappingOf(input.fieldMapping);
  if (!isBusinessDay(input.day)) throw failure("bad_request");
  const ctx = callContext(input);
  const request = (chart: string) => postAdapty(ctx, ADAPTY_ANALYTICS_URL, adaptyAnalyticsBody(mapping, { chart, from: input.day, to: input.day }));
  const revenue = await request("revenue");
  const refunds = await request("refund_money");
  const [gross, proceeds, net] = MONEY_FIELDS.map(([, key]) => metricTotalUnits(revenue, mapping.moneyFields[key], input.day, input.timeZone));
  const refunded = metricTotalUnits(refunds, mapping.moneyFields.gross, input.day, input.timeZone);
  if (refunded < 0n) throw shapeError();
  let customersPaid = gross! + refunded;
  if (customersPaid < 0n) {
    if (customersPaid < -CENT) throw shapeError();
    customersPaid = 0n;
  }
  assertMoneyOrder({ gross: gross!, proceeds: proceeds!, net: net! }, CENT);
  return { day: input.day, customersPaidCents: unitsToCents(customersPaid), proceedsCents: unitsToCents(proceeds!), netCents: unitsToCents(net!) };
}

// ---------------------------------------------------------------------------
// Phase 2 reads, exported for the returns pull (not part of a phase-1a window: they do not fit its request budget).
// `adapty-returns.ts` wraps them as the pull's returns reader (`adaptyReturnsReader`, §8.8.2).
// ---------------------------------------------------------------------------

const cohortValueSchema = z
  .object({
    period: z.number().int(),
    revenue_usd: decimalTextSchema.nullable().optional(),
    proceeds_usd: decimalTextSchema.nullable().optional(),
    net_revenue_usd: decimalTextSchema.nullable().optional(),
    subscribers: z.number().int().nonnegative().nullable().optional(),
    currently_active_period: z.boolean(),
  })
  .passthrough();
const cohortSegmentSchema = z
  .object({
    segment_start_date: z.string().nullable().optional(),
    type: labelSchema,
    total_installs: z.number().int().nonnegative().nullable().optional(),
    values: z.array(cohortValueSchema).max(MAX_COHORT_VALUES),
  })
  .passthrough();
const cohortResponseSchema = z.object({ data: z.array(cohortSegmentSchema).max(MAX_COHORT_SEGMENTS) }).passthrough();

export type AdaptyCohortRow = NormalizedBusinessBatch["cohorts"][number];
const ZERO_COHORT_CENTS = unitsToCents(0n);

/** A cohort amount: cumulative and normally ≥ 0; a cent of rounding below 0 reads as 0. */
export function cohortCents(text: string): string {
  const units = moneyUnits(text);
  if (units < -CENT) throw shapeError();
  return unitsToCents(units < 0n ? 0n : units);
}

/**
 * One campaign's cohort answer → cohort rows (scope `campaign`) for the final ages only: Adapty marks the period
 * closed (`currently_active_period: false`) and N full days passed after the install day by `asOfDay`. Amounts are
 * `revenue_usd` / `proceeds_usd` / `net_revenue_usd` (all three come whatever `accounting_type` says); the extra
 * daily periods after the last age are ignored. Fork (finance) phase 2: an install day of the range without a segment
 * (no install from this campaign that day) gets zero rows for its final ages, so its spend still counts in the return
 * (§4.4: a matured day without a row is a pull gap) and the read is on record for the pull's backfill.
 */
export function parseAdaptyCohortResponse(
  response: unknown,
  // Fork (finance) phase 3: `campaignKey` null = the app's every install, written as scope `all` rows without a key.
  options: { installFrom: BusinessDay; installTo: BusinessDay; asOfDay: BusinessDay; timeZone: string; campaignKey: string | null; ages?: readonly number[] },
): AdaptyCohortRow[] {
  if (options.campaignKey !== null && !EXTERNAL_ID.test(options.campaignKey)) throw failure("bad_request");
  const scoped = options.campaignKey === null
    ? { scope: "all" as const }
    : { scope: "campaign" as const, campaignKey: options.campaignKey };
  if (![options.installFrom, options.installTo, options.asOfDay].every(isBusinessDay) || options.installFrom > options.installTo) throw failure("bad_request");
  const parsed = cohortResponseSchema.safeParse(response);
  if (!parsed.success) throw shapeError();
  const ages = new Set(options.ages ?? BUSINESS_RETURN_AGES);
  const firstAge = Math.min(...ages);
  const rows: AdaptyCohortRow[] = [];
  const installDays = new Set<BusinessDay>();
  for (const segment of parsed.data.data) {
    const type = labelText(segment.type);
    if (type !== null && normalizeLabel(type) === "total") continue;
    if (!segment.segment_start_date) throw shapeError();
    const installDay = stampDay(segment.segment_start_date, options.timeZone);
    if (installDay < options.installFrom || installDay > options.installTo || installDays.has(installDay)) throw shapeError();
    installDays.add(installDay);
    // With `period_type: "days"` a period is the day number; periods that are all below the first age are an index.
    if (segment.values.length > 0 && segment.values.every((value) => value.period < firstAge)) throw shapeError();
    const periods = new Set<number>();
    for (const value of segment.values) {
      if (periods.has(value.period)) throw shapeError();
      periods.add(value.period);
      if (!ages.has(value.period) || value.currently_active_period || addDays(installDay, value.period) > options.asOfDay) continue;
      if (value.revenue_usd == null || value.proceeds_usd == null || value.net_revenue_usd == null) continue;
      rows.push({
        ...scoped,
        installDay,
        ageDays: value.period,
        grossCents: cohortCents(value.revenue_usd),
        proceedsCents: cohortCents(value.proceeds_usd),
        netCents: cohortCents(value.net_revenue_usd),
        ...(value.subscribers == null ? {} : { paidSubscribers: value.subscribers }),
        ...(segment.total_installs == null ? {} : { installs: segment.total_installs }),
      });
    }
  }
  const finalAges = [...ages].sort((a, b) => a - b);
  for (let installDay = options.installFrom; installDay <= options.installTo; installDay = addDays(installDay, 1)) {
    if (installDays.has(installDay)) continue;
    for (const ageDays of finalAges) {
      if (addDays(installDay, ageDays) > options.asOfDay) break;
      rows.push({
        ...scoped, installDay, ageDays,
        grossCents: ZERO_COHORT_CENTS, proceedsCents: ZERO_COHORT_CENTS, netCents: ZERO_COHORT_CENTS, paidSubscribers: 0, installs: 0,
      });
    }
  }
  return rows.sort((a, b) => (a.installDay === b.installDay ? a.ageDays - b.ageDays : a.installDay < b.installDay ? -1 : 1));
}

/**
 * Phase 2: one campaign's cohorts for an install range (`ADAPTY_COHORT_REQUESTS_PER_CAMPAIGN` request). The rows
 * and their `cohortWindow` go into a batch as they are (cohorts are upserted, never zeroed).
 */
export async function pullAdaptyCampaignCohorts(
  input: CallInput & { request: AdaptyCohortRequest; asOfDay: BusinessDay },
): Promise<{ cohorts: AdaptyCohortRow[]; cohortWindow: DayWindow }> {
  const { request } = input;
  if (!isBusinessDay(request.installFrom) || !isBusinessDay(request.installTo) || request.installFrom > request.installTo) throw failure("bad_request");
  if (!isBusinessDay(input.asOfDay)) throw failure("bad_request");
  // Fork (finance) phase 3: null reads the app's every install (scope `all`); a campaign key is checked as before.
  if (request.attributionCampaign !== null
    && (!EXTERNAL_ID.test(request.attributionCampaign) || request.attributionCampaign === ADAPTY_APPLE_TEST_CAMPAIGN_ID)) {
    throw failure("bad_request");
  }
  if (request.country !== undefined && !COUNTRY_CODE.test(request.country)) throw failure("bad_request");
  const response = await postAdapty(callContext(input), ADAPTY_COHORT_URL, adaptyCohortBody(request));
  const cohorts = parseAdaptyCohortResponse(response, {
    installFrom: request.installFrom,
    installTo: request.installTo,
    asOfDay: input.asOfDay,
    timeZone: input.timeZone,
    campaignKey: request.attributionCampaign,
    ages: request.ages,
  });
  return { cohorts, cohortWindow: { from: request.installFrom, to: request.installTo } };
}

// Fork (finance, 2026-12-04): a step's value is checked where it is read (`funnelCounts`), not here. Seen in production on
// 2026-12-04 (Securefield, install day 2026-09-14): the "No Data" series' Paid step came as 18446744073709552000 (2⁶⁴, an
// Adapty counter wrapped below zero); a series the parser never reads must not refuse the whole day.
const funnelStepSchema = z.object({ title: labelSchema, value: z.number().finite().nullable().optional() }).passthrough();
const churnReasonSchema = z.object({ title: labelSchema, value: z.number().int().nonnegative().nullable().optional() }).passthrough();
const funnelSeriesSchema = z.object({ title: labelSchema, type: labelSchema, values: z.array(funnelStepSchema).max(MAX_FUNNEL_STEPS) }).passthrough();
const funnelResponseSchema = z.object({ data: z.array(funnelSeriesSchema).max(MAX_SERIES) }).passthrough();

export interface AdaptyFunnelCounts {
  installs: number;
  trials: number;
  paid: number;
  /**
   * Fork (finance) plan 2026-12-04 Faz 1: trials that ended with "Billing Issue Detected" or "Entered Grace Period"
   * (the trial step's `churn_reasons`); present only when the answer lists exit reasons for the step.
   */
  trialBillingExits?: number;
  trialGraceExits?: number;
}
export interface AdaptyFunnelRow extends AdaptyFunnelCounts {
  /** The series title: the Apple Ads campaign id (`business_campaigns.attribution_key`). */
  campaignKey: string;
}

/**
 * Fork (finance, 2026-12-04): a funnel step Adapty titles generically. Seen in production on 2026-12-04 (Securefield,
 * every install day read): in a campaign series a step nobody of the series reached is titled "-1 period", "0 period"
 * or "1 period" (always value 0) in the place of "Paywall displayed", "Trial" or "Paid", and on the newest install day
 * no series has a "Paid" step at all (nobody paid yet). Every series still has the steps of the total series, in order.
 */
const ADAPTY_FUNNEL_GENERIC_STEP = /^-?\d+\s*period$/;

/**
 * One series' steps → installs, trials and paid. A step is found by its title, else, where the series titles it
 * generically, by its place among the total series' titles (`canon`). A step the whole answer lacks (the total series
 * has no "Trial" or "Paid": nobody reached it that day yet) counts 0. "Install" is always required; anything else that
 * does not fit is `response_shape`. Without a total series every step must carry its own title (the earlier rule).
 */
function funnelCounts(steps: ReadonlyArray<z.infer<typeof funnelStepSchema>>, canon: ReadonlyArray<string | null> | null): AdaptyFunnelCounts {
  const titles = steps.map((step) => {
    const title = labelText(step.title);
    return title === null ? null : normalizeLabel(title);
  });
  const indexOf = (name: string, optional: boolean): number | null => {
    const own = titles.indexOf(name);
    if (own >= 0) return own;
    if (canon !== null) {
      const at = canon.indexOf(name);
      if (at < 0 && optional) return null;
      const title = at >= 0 && canon.length === titles.length ? titles[at] : null;
      if (title != null && ADAPTY_FUNNEL_GENERIC_STEP.test(title)) return at;
    }
    throw shapeError();
  };
  // A count the parser reads must be a whole, non-negative, safe number; anything else is `response_shape`.
  const valueAt = (index: number | null) => {
    const value = index === null ? 0 : steps[index]?.value ?? 0;
    if (!Number.isSafeInteger(value) || value < 0) throw shapeError();
    return value;
  };
  const trial = indexOf("trial", true);
  const counts = { installs: valueAt(indexOf("install", false)), trials: valueAt(trial), paid: valueAt(indexOf("paid", true)) };
  const exits = trial === null ? null : trialExits(steps[trial]);
  return exits === null ? counts : { ...counts, ...exits };
}

/**
 * Fork (finance) plan 2026-12-04 Faz 1: the trial step's billing exits from its `churn_reasons` (`{ title, value }` items,
 * seen 2026-12-04: "Trial Expired", "Billing Issue Detected", "Entered Grace Period", …). Auxiliary: an absent or unreadable
 * list reads as no exit reasons (null), never as a broken answer.
 */
function trialExits(step: z.infer<typeof funnelStepSchema> | undefined): { trialBillingExits: number; trialGraceExits: number } | null {
  const reasons = (step as { churn_reasons?: unknown } | undefined)?.churn_reasons;
  if (!Array.isArray(reasons)) return null;
  const exits = { trialBillingExits: 0, trialGraceExits: 0 };
  let listed = false;
  for (const reason of reasons) {
    const item = churnReasonSchema.safeParse(reason);
    if (!item.success) continue;
    const title = labelText(item.data.title);
    const value = item.data.value ?? 0;
    if (title === null) continue;
    if (normalizeLabel(title) === "billing issue detected") exits.trialBillingExits += value;
    else if (normalizeLabel(title) === "entered grace period") exits.trialGraceExits += value;
    else continue;
    listed = true;
  }
  // A list without either reason (an empty one included) says nothing about billing exits.
  return listed ? exits : null;
}

/**
 * A funnel answer → installs, trials and paid per campaign of the install range (steps `Install`, `Trial`, `Paid`
 * by title). The `total` series is returned apart; Apple's test campaign and labels that are not campaign ids (no
 * campaign) are left out. Recent install days are still open (trials convert later).
 */
export function parseAdaptyFunnelResponse(response: unknown): { campaigns: AdaptyFunnelRow[]; total: AdaptyFunnelCounts | null } {
  const parsed = funnelResponseSchema.safeParse(response);
  if (!parsed.success) throw shapeError();
  const isTotal = (series: (typeof parsed.data.data)[number]) => {
    const type = labelText(series.type);
    return type !== null && normalizeLabel(type) === "total";
  };
  const totals = parsed.data.data.filter(isTotal);
  if (totals.length > 1) throw shapeError();
  // Fork (finance, 2026-12-04): the total series' step titles place the steps a campaign series titles generically.
  const canon = totals[0]
    ? totals[0].values.map((step) => {
      const title = labelText(step.title);
      return title === null ? null : normalizeLabel(title);
    })
    : null;
  const campaigns: AdaptyFunnelRow[] = [];
  const total: AdaptyFunnelCounts | null = totals[0] ? funnelCounts(totals[0].values, canon) : null;
  const seen = new Set<string>();
  for (const series of parsed.data.data) {
    if (isTotal(series)) continue;
    const type = labelText(series.type);
    const campaignKey = labelText(series.title) ?? type;
    if (campaignKey === null || campaignKey === ADAPTY_APPLE_TEST_CAMPAIGN_ID || !EXTERNAL_ID.test(campaignKey)) continue;
    if (seen.has(campaignKey)) throw shapeError();
    seen.add(campaignKey);
    campaigns.push({ campaignKey, ...funnelCounts(series.values, canon) });
  }
  return { campaigns: campaigns.sort((a, b) => (a.campaignKey < b.campaignKey ? -1 : a.campaignKey > b.campaignKey ? 1 : 0)), total };
}

/** Phase 2: installs → trials → paid per campaign for one install range (`ADAPTY_FUNNEL_REQUESTS_PER_RANGE` request). */
export async function pullAdaptyCampaignFunnel(
  input: CallInput & { installFrom: BusinessDay; installTo: BusinessDay },
): Promise<{ campaigns: AdaptyFunnelRow[]; total: AdaptyFunnelCounts | null }> {
  if (!isBusinessDay(input.installFrom) || !isBusinessDay(input.installTo) || input.installFrom > input.installTo) throw failure("bad_request");
  const response = await postAdapty(callContext(input), ADAPTY_FUNNEL_URL, adaptyFunnelBody(input));
  return parseAdaptyFunnelResponse(response);
}

/** Phase 2 (decision 2 of the integration): one analytics request per screen and day range (§8.8.2). */
export const ADAPTY_SCREEN_REQUESTS_PER_READ = 1;

/** One screen's revenue body: the `revenue` chart filtered by the screen (`filters.<filter>: [<id>]`), daily. */
export function adaptyScreenRevenueBody(request: { filter: BusinessScreenFilter; externalId: string; from: BusinessDay; to: BusinessDay }): Record<string, unknown> {
  return {
    chart_id: "revenue",
    filters: { date: [request.from, request.to], [request.filter]: [request.externalId] },
    period_unit: "day",
    format: "json",
  };
}

/** A screen's revenue on one day: gross (the mapping's `revenue`, tax in) and net (`net_revenue`), refunds deducted. */
export interface AdaptyScreenRevenueDay {
  day: BusinessDay;
  grossCents: string;
  netCents: string;
}

/**
 * One screen's revenue answer → every day of the range, a day without a point at 0 (the read is on record for the day).
 * Refunds are deducted on the refund day, so a day can come negative; a measure is never negative
 * (`business_measures_value_check`), so such a day reads 0.
 */
export function parseAdaptyScreenRevenue(
  response: unknown,
  options: { from: BusinessDay; to: BusinessDay; timeZone: string; fieldMapping?: unknown },
): AdaptyScreenRevenueDay[] {
  const mapping = adaptyMappingOf(options.fieldMapping);
  const window = { from: options.from, to: options.to };
  const points = (key: string) => onlySeries(chartMetric(response, key, window, options.timeZone))?.points ?? new Map<BusinessDay, string>();
  const gross = points(mapping.moneyFields.gross);
  const net = points(mapping.moneyFields.afterCommissionAndTax);
  const cents = (text: string | undefined) => {
    const units = text === undefined ? 0n : moneyUnits(text);
    return unitsToCents(units < 0n ? 0n : units);
  };
  return windowDays(window).map((day) => ({ day, grossCents: cents(gross.get(day)), netCents: cents(net.get(day)) }));
}

/** Phase 2: one screen's daily revenue for a range of at most 31 days (`ADAPTY_SCREEN_REQUESTS_PER_READ` request). */
export async function pullAdaptyScreenRevenue(
  input: CallInput & { filter: BusinessScreenFilter; externalId: string; from: BusinessDay; to: BusinessDay; fieldMapping?: unknown },
): Promise<AdaptyScreenRevenueDay[]> {
  if (!isBusinessDay(input.from) || !isBusinessDay(input.to) || input.from > input.to || addDays(input.from, BUSINESS_PULL_MAX_WINDOW_DAYS - 1) < input.to) {
    throw failure("bad_request");
  }
  if (!(BUSINESS_SCREEN_FILTERS as readonly string[]).includes(input.filter) || !EXTERNAL_ID.test(input.externalId)) throw failure("bad_request");
  const response = await postAdapty(callContext(input), ADAPTY_ANALYTICS_URL, adaptyScreenRevenueBody(input));
  return parseAdaptyScreenRevenue(response, { from: input.from, to: input.to, timeZone: input.timeZone, fieldMapping: input.fieldMapping });
}

/** The pull-service registry entry (only provider of phase 1a; H1: no Apple module exists). */
export const adaptyPullProvider: BusinessPullProvider = {
  maxWindowDays: adaptyMaxWindowDays,
  requestsForWindow: adaptyRequestsForWindow,
  createClaimState: (): AdaptyClaimState => ({ shortRetryUsed: false }),
  pullWindow: (input) => pullAdaptyWindow(input),
};
