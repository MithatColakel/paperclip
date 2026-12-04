/**
 * Fork (finance) plan 2026-12-04 Faz 2 (doc/business-finance.md §4.12): the 1-year forecast of the ad spend, read from the
 * rows the pull keeps (§8.8.8) and computed by the shared rules only (`calc-forecast.ts`).
 *
 * - Models (`loadBusinessForecastModels`): per product, from one Adapty source's monthly cohort curves, the whole app's and
 *   each ad country's model (multipliers to a year, the prior's value per install, the backtest, Adapty's 12-month ratio
 *   from its newest forecasts) and the plan-type facts of K1 (the annual plans' share of the 30-day value, the weekly and
 *   monthly plans' multiplier).
 * - Campaign forecasts (`loadBusinessCampaignForecasts`): Getiri's numbers of each ad campaign (`campaign-numbers.ts`: the
 *   7- and 30-day points of its curve with the install days, installs and paying subscribers behind them), the ad
 *   channel's spend, installs and taps of the last 30 days, and the model of its country (one country with multipliers)
 *   or of the app. Getiri's rows carry them (`forecast`), never in place of the 60-day verdict (K6).
 * - `GET /returns/forecast` (`buildBusinessForecastView`): the models, the campaigns of the last 30 days, the keywords of
 *   the last four weeks, the billing problems of the last 30 days and the month's "Reklam kârı".
 * Every query filters by `company_id` (H5); this file only reads (the weekly snapshot is `forecast-snapshots.ts`).
 */
import { and, desc, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import {
  businessAdKeywordDays,
  businessCampaigns,
  businessCohortCurves,
  businessCohortPredictions,
  businessCohortReturns,
  businessDataSources,
  businessForecastSnapshots,
  businessKeywordFunnelWeeks,
  businessLedgerEntries,
  businessMeasures,
  businessSubscriptionEventDays,
  projects,
  type Db,
} from "@paperclipai/db";
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  BUSINESS_FORECAST_AGES,
  BUSINESS_INSIGHT_NONE,
  BUSINESS_INSIGHT_TOTAL,
  addDays,
  asOfDay as financeAsOfDay,
  businessForecast,
  businessForecastModel,
  businessMonthDays,
  businessWeekStart,
  centsToUnits,
  unitsToCents,
  type BusinessCents,
  type BusinessDay,
  type BusinessForecast,
  type BusinessForecastCurveRow,
  type BusinessForecastModel,
  type BusinessForecastPoint,
  type BusinessForecastView,
  type BusinessIncomeBasis,
  type BusinessMonth,
  type BusinessReturnCurvePoint,
  type BusinessReturnsRow,
} from "@paperclipai/shared";
import type { AuthorizationActor } from "../authorization.js";
import type { BusinessFinanceSettingsRow, FinanceViewer } from "./access.js";
import { hideUnreadableProjectNames } from "./areas.js";
import { businessIncomeBasisOf, loadBusinessCampaignNumbers, type BusinessCampaignNumbers } from "./campaign-numbers.js";
import { financeTimeZone, type FinanceDbExecutor } from "./sources.js";
import { inFinanceReadSnapshot } from "./summary.js";

/** One product's models: the whole app, each ad country, and the plan-type facts (K1). */
export interface BusinessForecastModels {
  app: BusinessForecastModel | null;
  countries: Map<string, BusinessForecastModel>;
  plans: { annualShare30Percent: number | null; weeklyMonthlyK30: string | null };
}

/** The forecast settings of the company (K2, K8; the defaults while it has no settings row). */
export function businessForecastSettingsOf(settings: BusinessFinanceSettingsRow | null) {
  const defaults = BUSINESS_FINANCE_SETTINGS_DEFAULTS;
  return {
    targetRatio: settings?.forecastTargetRatio ?? defaults.forecastTargetRatio,
    keepPercent: settings?.forecastKeepPercent ?? defaults.forecastKeepPercent,
    stopPercent: settings?.forecastStopPercent ?? defaults.forecastStopPercent,
  };
}

const ID_CHUNK = 500;
/** Adapty's forecasts older than this are no second opinion any more. */
const ADAPTY_FORECAST_MAX_AGE_DAYS = 35;
const LAST_DAYS = 30;
const KEYWORD_WEEKS = 4;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}
const valueOf = (basis: BusinessIncomeBasis, row: { netCents: string; grossCents: string }) => (basis === "net" ? row.netCents : row.grossCents);
const toNumber = (cents: string) => Number(centsToUnits(cents)) / 1e7;

/** The models of the given products (see the file comment); a product without curves has none. */
export async function loadBusinessForecastModels(
  executor: FinanceDbExecutor,
  input: { companyId: string; projectIds: readonly string[]; basis: BusinessIncomeBasis; asOfDay: BusinessDay },
): Promise<Map<string, BusinessForecastModels>> {
  const out = new Map<string, BusinessForecastModels>();
  const ids = [...new Set(input.projectIds)];
  if (ids.length === 0) return out;
  // One Adapty source per product: the one with the most curve rows (a product has one in practice).
  const sources = await executor
    .select({ projectId: businessCohortCurves.projectId, sourceId: businessCohortCurves.sourceId, rows: sql<number>`count(*)::int` })
    .from(businessCohortCurves)
    .where(and(eq(businessCohortCurves.companyId, input.companyId), inArray(businessCohortCurves.projectId, ids), eq(businessCohortCurves.cohortUnit, "month")))
    .groupBy(businessCohortCurves.projectId, businessCohortCurves.sourceId);
  const sourceOf = new Map<string, string>();
  const best = new Map<string, number>();
  for (const row of sources) {
    if (row.projectId === null || row.sourceId === null) continue;
    if ((best.get(row.projectId) ?? -1) < row.rows) {
      best.set(row.projectId, row.rows);
      sourceOf.set(row.projectId, row.sourceId);
    }
  }
  for (const [projectId, sourceId] of sourceOf) {
    const curves = await executor
      .select({
        kind: businessCohortCurves.segmentKind,
        value: businessCohortCurves.segmentValue,
        cohortStart: businessCohortCurves.cohortStart,
        ageDays: businessCohortCurves.ageDays,
        netCents: businessCohortCurves.netCents,
        grossCents: businessCohortCurves.grossCents,
        installs: businessCohortCurves.installs,
      })
      .from(businessCohortCurves)
      .where(and(
        eq(businessCohortCurves.companyId, input.companyId),
        eq(businessCohortCurves.sourceId, sourceId),
        eq(businessCohortCurves.cohortUnit, "month"),
        inArray(businessCohortCurves.segmentKind, ["all", "country", "duration"]),
      ));
    const predictions = await executor
      .select({
        kind: businessCohortPredictions.segmentKind,
        value: businessCohortPredictions.segmentValue,
        cohortStart: businessCohortPredictions.cohortStart,
        measuredWeek: businessCohortPredictions.measuredWeek,
        netCents: businessCohortPredictions.netCents,
        grossCents: businessCohortPredictions.grossCents,
      })
      .from(businessCohortPredictions)
      .where(and(
        eq(businessCohortPredictions.companyId, input.companyId),
        eq(businessCohortPredictions.sourceId, sourceId),
        eq(businessCohortPredictions.cohortUnit, "month"),
        eq(businessCohortPredictions.horizonMonths, 12),
        inArray(businessCohortPredictions.segmentKind, ["all", "country"]),
        gte(businessCohortPredictions.measuredWeek, addDays(input.asOfDay, -ADAPTY_FORECAST_MAX_AGE_DAYS)),
      ))
      .orderBy(desc(businessCohortPredictions.measuredWeek));
    const curvesBy = new Map<string, BusinessForecastCurveRow[]>();
    for (const row of curves) {
      const key = `${row.kind}:${row.value}`;
      const list = curvesBy.get(key) ?? [];
      list.push({ cohortStart: row.cohortStart, ageDays: row.ageDays, valueCents: valueOf(input.basis, row), installs: row.installs });
      curvesBy.set(key, list);
    }
    const adaptyBy = new Map<string, Array<{ cohortStart: BusinessDay; valueCents: BusinessCents }>>();
    const seen = new Set<string>();
    for (const row of predictions) {
      const key = `${row.kind}:${row.value}`;
      if (seen.has(`${key}:${row.cohortStart}`)) continue; // newest week first
      seen.add(`${key}:${row.cohortStart}`);
      const list = adaptyBy.get(key) ?? [];
      list.push({ cohortStart: row.cohortStart, valueCents: valueOf(input.basis, row) });
      adaptyBy.set(key, list);
    }
    const model = (key: string, segment: string) =>
      curvesBy.has(key) ? businessForecastModel({ segment, curves: curvesBy.get(key)!, adapty: adaptyBy.get(key) ?? [] }) : null;
    const countries = new Map<string, BusinessForecastModel>();
    for (const key of curvesBy.keys()) {
      if (!key.startsWith("country:")) continue;
      const code = key.slice("country:".length);
      countries.set(code, model(key, code)!);
    }
    out.set(projectId, { app: model("all:", "all"), countries, plans: planFacts(curvesBy) });
  }
  return out;
}

/** K1: the annual plans' share of the newest cohorts' 30-day value, and the weekly and monthly plans' multiplier to a year. */
function planFacts(curvesBy: Map<string, BusinessForecastCurveRow[]>): BusinessForecastModels["plans"] {
  const at = (key: string, age: number) => new Map((curvesBy.get(key) ?? []).filter((row) => row.ageDays === age).map((row) => [row.cohortStart, toNumber(row.valueCents)]));
  const plans = ["duration:weekly", "duration:monthly"];
  const annual30 = at("duration:annual", 30);
  const plan30 = plans.map((key) => at(key, 30));
  const plan365 = plans.map((key) => at(key, 365));
  const recent = [...new Set(plan30.flatMap((map) => [...map.keys()]))].sort().reverse().slice(0, 3);
  let annual = 0;
  let total = 0;
  for (const cohort of recent) {
    const subscriptions = plan30.reduce((sum, map) => sum + (map.get(cohort) ?? 0), 0);
    annual += annual30.get(cohort) ?? 0;
    total += subscriptions + (annual30.get(cohort) ?? 0);
  }
  let top = 0;
  let bottom = 0;
  let cohorts = 0;
  for (const cohort of new Set(plan365.flatMap((map) => [...map.keys()]))) {
    const year = plan365.reduce((sum, map) => sum + (map.get(cohort) ?? 0), 0);
    const day30 = plan30.reduce((sum, map) => sum + (map.get(cohort) ?? 0), 0);
    if (day30 <= 0) continue;
    top += year;
    bottom += day30;
    cohorts += 1;
  }
  return {
    annualShare30Percent: total > 0 ? Math.round((annual / total) * 100) : null,
    weeklyMonthlyK30: cohorts >= 3 && bottom > 0 ? (Math.round((top / bottom) * 10_000) / 10_000).toFixed(4) : null,
  };
}

/** The model that forecasts a campaign and the one whose value is its prior: its one country's when it has them. */
export function businessForecastModelsFor(models: BusinessForecastModels | undefined, countries: readonly string[]): { model: BusinessForecastModel | null; prior: BusinessForecastModel | null } {
  if (!models) return { model: null, prior: null };
  const single = countries.length === 1 ? models.countries.get(countries[0]!.toUpperCase()) : undefined;
  const model = single && single.multipliers[30] !== null ? single : models.app;
  const prior = single && single.value30PerInstallCents !== null ? single : models.app;
  return { model, prior };
}

/** A curve point at an age as the forecast reads it; null without a value. */
function pointAt(curve: readonly BusinessReturnCurvePoint[], age: number): BusinessForecastPoint | null {
  const at = curve.find((point) => point.ageDays === age);
  if (!at || at.ratio === null) return null;
  return { ratio: at.ratio, spendCents: at.basisSpendCents, installDays: at.dayCount ?? 0, installs: at.installs ?? null, paidSubscribers: at.paidSubscribers ?? null };
}

export interface BusinessCampaignForecastResult {
  forecast: BusinessForecast | null;
  countries: string[];
  spend30Cents: BusinessCents;
  installs30: number | null;
  taps30: number | null;
}

/** The point a campaign's forecast stands on (30 days, else 7 days) and the install days it counts. */
function basisPoint(curve: readonly BusinessReturnCurvePoint[]): BusinessReturnCurvePoint | null {
  for (const age of [30, 7]) {
    const at = curve.find((point) => point.ageDays === age);
    if (at && at.ratio !== null && (at.installs ?? 0) > 0 && at.installFromDay && at.installThroughDay) return at;
  }
  return null;
}

/**
 * Each campaign's forecast (see the file comment); campaigns of a product without a model forecast nothing. The
 * attribution share (Adapty installs per ad-channel install) is the campaign's own on the install days its forecast
 * stands on, else its product's over its campaigns; `models` saves a second load when the caller has them.
 */
export async function loadBusinessCampaignForecasts(
  executor: FinanceDbExecutor,
  input: {
    companyId: string;
    settings: BusinessFinanceSettingsRow | null;
    asOfDay: BusinessDay;
    basis: BusinessIncomeBasis;
    numbers: readonly BusinessCampaignNumbers[];
    models?: Map<string, BusinessForecastModels>;
  },
): Promise<Map<string, BusinessCampaignForecastResult>> {
  const out = new Map<string, BusinessCampaignForecastResult>();
  const ids = input.numbers.map((numbers) => numbers.campaignId);
  if (ids.length === 0) return out;
  const countries = new Map<string, string[]>();
  const counts = new Map<string, { installs: number | null; taps: number | null }>();
  const from = addDays(input.asOfDay, -(LAST_DAYS - 1));
  // The install days each campaign's forecast stands on, for its own attribution share.
  const ranges = new Map<string, { point: BusinessReturnCurvePoint; from: BusinessDay; to: BusinessDay }>();
  for (const numbers of input.numbers) {
    const point = basisPoint(numbers.curve);
    if (point) ranges.set(numbers.campaignId, { point, from: point.installFromDay!, to: point.installThroughDay! });
  }
  const earliest = [...ranges.values()].reduce<BusinessDay | null>((day, range) => (day === null || range.from < day ? range.from : day), null);
  const adInstallsInRange = new Map<string, number>();
  for (const part of chunks(ids, ID_CHUNK)) {
    const rows = await executor
      .select({ id: businessCampaigns.id, countries: businessCampaigns.countries })
      .from(businessCampaigns)
      .where(and(eq(businessCampaigns.companyId, input.companyId), inArray(businessCampaigns.id, part)));
    for (const row of rows) countries.set(row.id, (row.countries ?? []).filter((code): code is string => typeof code === "string").map((code) => code.toUpperCase()));
    const measures = await executor
      .select({ id: businessMeasures.businessCampaignId, metric: businessMeasures.metric, value: sql<string>`sum(${businessMeasures.value})::text` })
      .from(businessMeasures)
      .where(and(
        eq(businessMeasures.companyId, input.companyId),
        inArray(businessMeasures.businessCampaignId, part),
        inArray(businessMeasures.metric, ["ad_installs", "ad_taps"]),
        gte(businessMeasures.day, from),
        lte(businessMeasures.day, input.asOfDay),
      ))
      .groupBy(businessMeasures.businessCampaignId, businessMeasures.metric);
    for (const row of measures) {
      const entry = counts.get(row.id as string) ?? { installs: null, taps: null };
      const count = Math.round(Number(row.value));
      if (row.metric === "ad_installs") entry.installs = count;
      else entry.taps = count;
      counts.set(row.id as string, entry);
    }
    if (earliest !== null) {
      const daily = await executor
        .select({ id: businessMeasures.businessCampaignId, day: businessMeasures.day, value: sql<string>`sum(${businessMeasures.value})::text` })
        .from(businessMeasures)
        .where(and(
          eq(businessMeasures.companyId, input.companyId),
          inArray(businessMeasures.businessCampaignId, part),
          eq(businessMeasures.metric, "ad_installs"),
          gte(businessMeasures.day, earliest),
          lte(businessMeasures.day, input.asOfDay),
        ))
        .groupBy(businessMeasures.businessCampaignId, businessMeasures.day);
      for (const row of daily) {
        const range = ranges.get(row.id as string);
        if (!range || row.day < range.from || row.day > range.to) continue;
        adInstallsInRange.set(row.id as string, (adInstallsInRange.get(row.id as string) ?? 0) + Math.round(Number(row.value)));
      }
    }
  }
  // The attribution share: the campaign's own, else its product's over the campaigns that have one.
  const own = new Map<string, number>();
  const product = new Map<string, { adapty: number; ad: number }>();
  for (const numbers of input.numbers) {
    const range = ranges.get(numbers.campaignId);
    const ad = adInstallsInRange.get(numbers.campaignId) ?? 0;
    if (!range || ad <= 0) continue;
    const adapty = range.point.installs ?? 0;
    own.set(numbers.campaignId, adapty / ad);
    if (numbers.projectId) {
      const sum = product.get(numbers.projectId) ?? { adapty: 0, ad: 0 };
      sum.adapty += adapty;
      sum.ad += ad;
      product.set(numbers.projectId, sum);
    }
  }
  const models = input.models ?? await loadBusinessForecastModels(executor, {
    companyId: input.companyId,
    projectIds: input.numbers.flatMap((numbers) => (numbers.projectId ? [numbers.projectId] : [])),
    basis: input.basis,
    asOfDay: input.asOfDay,
  });
  const settings = businessForecastSettingsOf(input.settings);
  for (const numbers of input.numbers) {
    const campaignCountries = countries.get(numbers.campaignId) ?? [];
    const { model, prior } = businessForecastModelsFor(numbers.projectId ? models.get(numbers.projectId) : undefined, campaignCountries);
    const count = counts.get(numbers.campaignId) ?? { installs: null, taps: null };
    const productShare = numbers.projectId ? product.get(numbers.projectId) : undefined;
    const coverage = own.get(numbers.campaignId) ?? (productShare && productShare.ad > 0 ? productShare.adapty / productShare.ad : null);
    out.set(numbers.campaignId, {
      forecast: model === null ? null : businessForecast({
        model,
        prior,
        d7: pointAt(numbers.curve, 7),
        d30: pointAt(numbers.curve, 30),
        coverage,
        current: { spendCents: numbers.last30SpendCents, installs: count.installs, taps: count.taps },
        targetRatio: settings.targetRatio,
        keepPercent: settings.keepPercent,
        stopPercent: settings.stopPercent,
      }),
      countries: campaignCountries,
      spend30Cents: numbers.last30SpendCents,
      installs30: count.installs,
      taps30: count.taps,
    });
  }
  return out;
}

/**
 * The attribution share of a product's (one country's) ad campaigns over the last 60 days: Adapty-attributed installs
 * (their cohort rows at 7 days) per ad-channel install on the same install days; null without both.
 */
export async function loadBusinessForecastCoverage(
  executor: FinanceDbExecutor,
  input: { companyId: string; projectId: string; country: string | null; asOfDay: BusinessDay },
): Promise<number | null> {
  const campaigns = await executor
    .select({ id: businessCampaigns.id })
    .from(businessCampaigns)
    .where(and(
      eq(businessCampaigns.companyId, input.companyId),
      eq(businessCampaigns.projectId, input.projectId),
      eq(businessCampaigns.kind, "ad_campaign"),
      input.country === null ? undefined : sql`${businessCampaigns.countries} @> ${JSON.stringify([input.country])}::jsonb`,
    ));
  const ids = campaigns.map((row) => row.id);
  if (ids.length === 0) return null;
  const from = addDays(input.asOfDay, -59);
  const to = addDays(input.asOfDay, -7);
  const [adapty] = await executor
    .select({ installs: sql<string>`coalesce(sum(${businessCohortReturns.installs}), 0)::text` })
    .from(businessCohortReturns)
    .where(and(
      eq(businessCohortReturns.companyId, input.companyId),
      eq(businessCohortReturns.scope, "campaign"),
      inArray(businessCohortReturns.businessCampaignId, ids),
      eq(businessCohortReturns.ageDays, 7),
      gte(businessCohortReturns.installDay, from),
      lte(businessCohortReturns.installDay, to),
    ));
  const [ad] = await executor
    .select({ installs: sql<string>`coalesce(sum(${businessMeasures.value}), 0)::text` })
    .from(businessMeasures)
    .where(and(
      eq(businessMeasures.companyId, input.companyId),
      inArray(businessMeasures.businessCampaignId, ids),
      eq(businessMeasures.metric, "ad_installs"),
      gte(businessMeasures.day, from),
      lte(businessMeasures.day, to),
    ));
  const adaptyInstalls = Number(adapty?.installs ?? 0);
  const adInstalls = Number(ad?.installs ?? 0);
  return adaptyInstalls > 0 && adInstalls > 0 ? adaptyInstalls / adInstalls : null;
}

/** Getiri: each ad row carries its campaign's forecast; a row of a product without a model carries none (no field). */
export function attachBusinessForecasts(rows: BusinessReturnsRow[], forecasts: ReadonlyMap<string, BusinessCampaignForecastResult>): void {
  for (const row of rows) {
    if (row.kind !== "ad_campaign") continue;
    const forecast = forecasts.get(row.id)?.forecast;
    if (forecast) row.forecast = forecast;
  }
}

// ---------------------------------------------------------------------------
// GET /returns/forecast
// ---------------------------------------------------------------------------

export interface BusinessForecastContext {
  companyId: string;
  settings: BusinessFinanceSettingsRow | null;
  month: BusinessMonth;
  now: Date;
  projectId?: string;
}

/** Ad campaigns with spend between two days (one product's with `projectId`). */
export async function businessForecastCampaignIds(executor: FinanceDbExecutor, input: { companyId: string; from: BusinessDay; to: BusinessDay; projectId?: string }): Promise<string[]> {
  const rows = await executor
    .select({ id: businessLedgerEntries.businessCampaignId })
    .from(businessLedgerEntries)
    .innerJoin(businessCampaigns, and(
      eq(businessCampaigns.id, businessLedgerEntries.businessCampaignId),
      eq(businessCampaigns.companyId, input.companyId),
      eq(businessCampaigns.kind, "ad_campaign"),
      input.projectId === undefined ? undefined : eq(businessCampaigns.projectId, input.projectId),
    ))
    .where(and(
      eq(businessLedgerEntries.companyId, input.companyId),
      eq(businessLedgerEntries.category, "ad_spend"),
      isNull(businessLedgerEntries.voidedAt),
      gte(businessLedgerEntries.day, input.from),
      lte(businessLedgerEntries.day, input.to),
    ))
    .groupBy(businessLedgerEntries.businessCampaignId)
    .having(sql`sum(${businessLedgerEntries.usdCents}) > 0`);
  return rows.map((row) => row.id as string);
}

type KeywordRow = BusinessForecastView["keywords"][number];

/**
 * The keywords of the last four complete install weeks (Adapty), with the ad channel's numbers of the same weeks once sent
 * (USD rows only: a keyword row's spend is in its report's currency). A keyword's value per install comes from its weekly
 * cohorts with final values; with the channel's spend and installs it gets a full forecast against its own CPI, its
 * attribution share being its Adapty installs per ad install of those weeks.
 */
async function loadForecastKeywords(
  executor: FinanceDbExecutor,
  input: { companyId: string; asOfDay: BusinessDay; basis: BusinessIncomeBasis; projectIds: readonly string[]; models: Map<string, BusinessForecastModels>; targetRatio: string; keepPercent: number; stopPercent: number },
): Promise<{ rows: KeywordRow[]; totals: BusinessForecastView["keywordTotals"] }> {
  const empty = { rows: [], totals: { installs: 0, withoutKeyword: 0, weeks: 0 } };
  if (input.projectIds.length === 0) return empty;
  const lastWeek = addDays(businessWeekStart(input.asOfDay), -7);
  const firstWeek = addDays(lastWeek, -7 * (KEYWORD_WEEKS - 1));
  const funnel = await executor
    .select({
      projectId: businessKeywordFunnelWeeks.projectId,
      keyword: businessKeywordFunnelWeeks.keyword,
      weeks: sql<number>`count(*)::int`,
      installs: sql<number>`sum(${businessKeywordFunnelWeeks.installs})::int`,
      trials: sql<number>`sum(${businessKeywordFunnelWeeks.trials})::int`,
      paid: sql<number>`sum(${businessKeywordFunnelWeeks.paid})::int`,
      exits: sql<number>`sum(${businessKeywordFunnelWeeks.trialBillingExits})::int`,
    })
    .from(businessKeywordFunnelWeeks)
    .where(and(
      eq(businessKeywordFunnelWeeks.companyId, input.companyId),
      inArray(businessKeywordFunnelWeeks.projectId, [...input.projectIds]),
      gte(businessKeywordFunnelWeeks.weekStart, firstWeek),
      lte(businessKeywordFunnelWeeks.weekStart, lastWeek),
    ))
    .groupBy(businessKeywordFunnelWeeks.projectId, businessKeywordFunnelWeeks.keyword);
  if (funnel.length === 0) return empty;
  const totals = { installs: 0, withoutKeyword: 0, weeks: 0 };
  for (const row of funnel) {
    if (row.keyword === BUSINESS_INSIGHT_TOTAL) {
      totals.installs += row.installs;
      totals.weeks = Math.max(totals.weeks, row.weeks);
    } else if (row.keyword === BUSINESS_INSIGHT_NONE) totals.withoutKeyword += row.installs;
  }
  const keywordIds = funnel.filter((row) => row.keyword !== BUSINESS_INSIGHT_TOTAL && row.keyword !== BUSINESS_INSIGHT_NONE).map((row) => row.keyword);
  // Each keyword's weekly cohorts with final values at 7 and 30 days: value, installs, payers and weeks behind them.
  const curves = keywordIds.length === 0 ? [] : await executor
    .select({
      keyword: businessCohortCurves.segmentValue,
      ageDays: businessCohortCurves.ageDays,
      value: sql<string>`sum(${input.basis === "net" ? businessCohortCurves.netCents : businessCohortCurves.grossCents})::text`,
      installs: sql<number>`coalesce(sum(${businessCohortCurves.installs}), 0)::int`,
      payers: sql<number | null>`sum(${businessCohortCurves.paidSubscribers})::int`,
      weeks: sql<number>`count(*)::int`,
    })
    .from(businessCohortCurves)
    .where(and(
      eq(businessCohortCurves.companyId, input.companyId),
      eq(businessCohortCurves.segmentKind, "keyword"),
      eq(businessCohortCurves.cohortUnit, "week"),
      inArray(businessCohortCurves.segmentValue, keywordIds),
      inArray(businessCohortCurves.ageDays, [7, 30]),
    ))
    .groupBy(businessCohortCurves.segmentValue, businessCohortCurves.ageDays);
  const points = new Map<string, BusinessForecastPoint>();
  for (const row of curves) {
    if (row.installs <= 0) continue;
    points.set(`${row.keyword}:${row.ageDays}`, {
      ratio: null,
      spendCents: "0.0000000",
      installDays: row.weeks * 7,
      installs: row.installs,
      paidSubscribers: row.payers,
      valuePerInstallCents: unitsToCents(centsToUnits(row.value) / BigInt(row.installs)),
    });
  }
  // The ad channel's keyword rows of the same weeks, USD only: names, the campaign, spend, installs and taps.
  const apple = keywordIds.length === 0 ? [] : await executor
    .select({
      keywordId: businessAdKeywordDays.keywordExternalId,
      keyword: sql<string>`max(${businessAdKeywordDays.keyword})`,
      campaignId: sql<string>`max(${businessAdKeywordDays.businessCampaignId}::text)`,
      spend: sql<string>`sum(${businessAdKeywordDays.spendCents})::text`,
      installs: sql<number>`sum(${businessAdKeywordDays.installs})::int`,
      taps: sql<number>`sum(${businessAdKeywordDays.taps})::int`,
    })
    .from(businessAdKeywordDays)
    .where(and(
      eq(businessAdKeywordDays.companyId, input.companyId),
      inArray(businessAdKeywordDays.keywordExternalId, keywordIds),
      eq(businessAdKeywordDays.currency, "USD"),
      gte(businessAdKeywordDays.day, firstWeek),
      lte(businessAdKeywordDays.day, addDays(lastWeek, 6)),
    ))
    .groupBy(businessAdKeywordDays.keywordExternalId);
  const appleBy = new Map(apple.map((row) => [row.keywordId, row]));
  const target = Number(input.targetRatio);
  const rows: KeywordRow[] = [];
  for (const row of funnel) {
    if (row.keyword === BUSINESS_INSIGHT_TOTAL || row.keyword === BUSINESS_INSIGHT_NONE) continue;
    const model = (row.projectId ? input.models.get(row.projectId)?.app : null) ?? null;
    const d7 = points.get(`${row.keyword}:7`) ?? null;
    const d30 = points.get(`${row.keyword}:30`) ?? null;
    const ad = appleBy.get(row.keyword);
    const adInstalls = ad && ad.installs > 0 ? ad.installs : null;
    const spend = ad && adInstalls !== null ? ad.spend : null;
    // The keyword's own attribution share over the same weeks (Adapty's funnel installs per ad install).
    const coverage = adInstalls !== null && row.installs > 0 ? row.installs / adInstalls : null;
    const forecast = model && spend !== null && (d30 !== null || d7 !== null)
      ? businessForecast({
        model, prior: model, d7, d30, coverage,
        current: { spendCents: spend, installs: adInstalls, taps: ad?.taps ?? null },
        targetRatio: input.targetRatio, keepPercent: input.keepPercent, stopPercent: input.stopPercent,
      })
      : null;
    // Without the channel's numbers: the value per Adapty install carried to a year with the app's multipliers.
    const k30 = model?.multipliers[30] ? Number(model.multipliers[30]) : null;
    const k7 = model?.multipliers[7] ? Number(model.multipliers[7]) : null;
    const v30 = d30?.valuePerInstallCents ?? null;
    const v7 = d7?.valuePerInstallCents ?? null;
    const year = v30 !== null && k30 !== null ? toNumber(v30) * k30 : v7 !== null && k7 !== null ? toNumber(v7) * k7 : null;
    const value365 = forecast?.valuePerInstall365Cents ?? (year === null ? null : unitsToCents(BigInt(Math.round(year * 1e7))));
    rows.push({
      keywordId: row.keyword,
      keyword: ad?.keyword ?? null,
      campaignId: ad?.campaignId ?? null,
      projectId: row.projectId,
      installs: row.installs,
      trials: row.trials,
      paid: row.paid,
      trialBillingExits: row.exits,
      value7PerInstallCents: v7,
      value30PerInstallCents: v30,
      value365PerInstallCents: value365,
      ceilingCpiCents: forecast?.ceilingCpiCents ?? (value365 === null ? null : unitsToCents(BigInt(Math.round((toNumber(value365) / target) * 1e7)))),
      spendCents: spend,
      adInstalls,
      costPerInstallCents: forecast?.costPerInstallCents ?? null,
      forecast,
    });
  }
  rows.sort((a, b) => b.installs - a.installs || (a.keywordId < b.keywordId ? -1 : 1));
  return { rows, totals };
}

/** Billing problems of the last 30 days: per campaign (its attribution key) and in total. */
async function loadForecastBilling(
  executor: FinanceDbExecutor,
  input: { companyId: string; asOfDay: BusinessDay; projectIds: readonly string[]; campaigns: Array<{ id: string; key: string }> },
) {
  const from = addDays(input.asOfDay, -(LAST_DAYS - 1));
  const byKey = new Map<string, { grace: number; billing: number }>();
  let grace: number | null = null;
  let billing: number | null = null;
  if (input.projectIds.length > 0) {
    const events = await executor
      .select({ event: businessSubscriptionEventDays.event, value: businessSubscriptionEventDays.value, count: sql<number>`sum(${businessSubscriptionEventDays.count})::int` })
      .from(businessSubscriptionEventDays)
      .where(and(
        eq(businessSubscriptionEventDays.companyId, input.companyId),
        inArray(businessSubscriptionEventDays.projectId, [...input.projectIds]),
        eq(businessSubscriptionEventDays.dimension, "campaign"),
        gte(businessSubscriptionEventDays.day, from),
        lte(businessSubscriptionEventDays.day, input.asOfDay),
      ))
      .groupBy(businessSubscriptionEventDays.event, businessSubscriptionEventDays.value);
    for (const row of events) {
      if (row.value === BUSINESS_INSIGHT_TOTAL) {
        if (row.event === "grace_period") grace = (grace ?? 0) + row.count;
        else billing = (billing ?? 0) + row.count;
        continue;
      }
      const entry = byKey.get(row.value) ?? { grace: 0, billing: 0 };
      if (row.event === "grace_period") entry.grace += row.count;
      else entry.billing += row.count;
      byKey.set(row.value, entry);
    }
  }
  const ids = input.campaigns.map((campaign) => campaign.id);
  const exits = new Map<string, { trials: number; billing: number; grace: number }>();
  let trials: number | null = null;
  let trialExits: number | null = null;
  if (ids.length > 0) {
    const rows = await executor
      .select({ id: businessMeasures.businessCampaignId, metric: businessMeasures.metric, value: sql<string>`sum(${businessMeasures.value})::text` })
      .from(businessMeasures)
      .where(and(
        eq(businessMeasures.companyId, input.companyId),
        inArray(businessMeasures.businessCampaignId, ids),
        inArray(businessMeasures.metric, ["trials_started_by_install", "trial_billing_exits_by_install", "trial_grace_exits_by_install"]),
        gte(businessMeasures.day, from),
        lte(businessMeasures.day, input.asOfDay),
      ))
      .groupBy(businessMeasures.businessCampaignId, businessMeasures.metric);
    for (const row of rows) {
      const entry = exits.get(row.id as string) ?? { trials: 0, billing: 0, grace: 0 };
      const value = Math.round(Number(row.value));
      if (row.metric === "trials_started_by_install") {
        entry.trials += value;
        trials = (trials ?? 0) + value;
      } else if (row.metric === "trial_billing_exits_by_install") {
        entry.billing += value;
        trialExits = (trialExits ?? 0) + value;
      } else entry.grace += value;
      exits.set(row.id as string, entry);
    }
  }
  const perCampaign = new Map(input.campaigns.map((campaign) => {
    const own = exits.get(campaign.id);
    const events = byKey.get(campaign.key);
    return [campaign.id, {
      trials: own?.trials ?? null,
      trialBillingExits: own ? own.billing : null,
      trialGraceExits: own ? own.grace : null,
      graceEntries: events ? events.grace : grace === null ? null : 0,
      billingIssueEntries: events ? events.billing : billing === null ? null : 0,
    }] as const;
  }));
  return { perCampaign, total: { graceEntries: grace, billingIssueEntries: billing, trialBillingExits: trialExits, trials } };
}

/**
 * The month's "Reklam kârı" (§4.9): the month's spend of the campaigns that have a forecast, with their 1-year returns:
 * installs, CPI, a year's value per install, the expected revenue and profit, the return and the break-even day.
 * `spendCents` is every campaign's spend and `coveredPercent` the share with a forecast; the rest is not estimated.
 */
function adProfitOf(
  campaigns: BusinessForecastView["campaigns"],
  numbers: ReadonlyMap<string, BusinessCampaignNumbers>,
): BusinessForecastView["adProfit"] {
  // Amounts in cents (floats only for the forecast's estimates; stored back as 7-decimal cents once).
  let spend = 0n;
  let covered = 0n;
  let revenue = 0;
  let installs: number | null = null;
  let installSpend = 0n;
  const curve = new Map<number, number>();
  for (const campaign of campaigns) {
    const month = numbers.get(campaign.campaignId);
    if (!month) continue;
    const monthSpend = centsToUnits(month.monthSpendCents);
    spend += monthSpend;
    const expected = campaign.forecast?.roas365.expected;
    if (expected == null) continue;
    covered += monthSpend;
    const spent = Number(monthSpend) / 1e7;
    revenue += spent * Number(expected);
    if (month.monthInstalls !== null && month.monthInstalls > 0) {
      installs = (installs ?? 0) + month.monthInstalls;
      installSpend += monthSpend;
    }
    for (const point of campaign.forecast!.curve) {
      if (point.ratio === null) continue;
      curve.set(point.ageDays, (curve.get(point.ageDays) ?? 0) + spent * Number(point.ratio));
    }
  }
  const coveredCents = Number(covered) / 1e7;
  let breakEvenDay: number | null = null;
  let previous: { age: number; ratio: number } | null = null;
  for (const age of BUSINESS_FORECAST_AGES) {
    const at = curve.get(age);
    if (at === undefined || coveredCents <= 0) continue;
    const ratio = at / coveredCents;
    if (ratio >= 1) {
      breakEvenDay = previous === null ? age : Math.ceil(previous.age + ((1 - previous.ratio) / (ratio - previous.ratio)) * (age - previous.age));
      break;
    }
    previous = { age, ratio };
  }
  const roas = coveredCents > 0 ? revenue / coveredCents : null;
  const cents = (value: number) => unitsToCents(BigInt(Math.round(value * 1e7)));
  const installSpendCents = Number(installSpend) / 1e7;
  return {
    spendCents: unitsToCents(spend),
    installs,
    costPerInstallCents: installs && installs > 0 ? unitsToCents(installSpend / BigInt(installs)) : null,
    valuePerInstall365Cents: roas !== null && installs && installs > 0 ? cents((installSpendCents * roas) / installs) : null,
    expectedRevenueCents: roas === null ? null : cents(revenue),
    expectedProfitCents: roas === null ? null : cents(revenue - coveredCents),
    roas365: roas === null ? null : (Math.round(roas * 10_000) / 10_000).toFixed(4),
    breakEvenDay,
    coveredPercent: spend > 0n ? Math.round((Number(covered) / Number(spend)) * 100) : null,
  };
}

async function loadBusinessForecastView(executor: FinanceDbExecutor, context: BusinessForecastContext): Promise<BusinessForecastView> {
  const asOf = financeAsOfDay(context.now, financeTimeZone(context.settings));
  const basis = businessIncomeBasisOf(context.settings);
  const settings = businessForecastSettingsOf(context.settings);
  const view = businessMonthDays(context.month, asOf);
  const ids = new Set(await businessForecastCampaignIds(executor, { companyId: context.companyId, from: addDays(asOf, -(LAST_DAYS - 1)), to: asOf, projectId: context.projectId }));
  if (view.throughDay !== null) {
    for (const id of await businessForecastCampaignIds(executor, { companyId: context.companyId, from: view.firstDay, to: view.throughDay, projectId: context.projectId })) ids.add(id);
  }
  const numbers = await loadBusinessCampaignNumbers(executor, { companyId: context.companyId, settings: context.settings, campaignIds: [...ids], now: context.now, month: context.month });
  const list = [...numbers.campaigns.values()];

  // The products: the campaigns' and the Adapty sources' (a product with a model but no campaign yet still shows it).
  const sourceProducts = await executor
    .select({ projectId: businessDataSources.projectId })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, context.companyId), eq(businessDataSources.service, "adapty"), ne(businessDataSources.connectionStatus, "not_connected")));
  const projectIds = [...new Set([
    ...list.flatMap((entry) => (entry.projectId ? [entry.projectId] : [])),
    ...sourceProducts.flatMap((row) => (row.projectId ? [row.projectId] : [])),
  ])].filter((id) => context.projectId === undefined || id === context.projectId);
  // One load of the models for the products and the campaigns (a campaign's product may be outside a `projectId` filter).
  const models = await loadBusinessForecastModels(executor, {
    companyId: context.companyId,
    projectIds: [...new Set([...projectIds, ...list.flatMap((entry) => (entry.projectId ? [entry.projectId] : []))])],
    basis,
    asOfDay: asOf,
  });
  const forecasts = await loadBusinessCampaignForecasts(executor, { companyId: context.companyId, settings: context.settings, asOfDay: asOf, basis, numbers: list, models });
  const names = projectIds.length === 0 ? [] : await executor
    .select({ id: projects.id, name: projects.name })
    .from(projects)
    .where(and(eq(projects.companyId, context.companyId), inArray(projects.id, projectIds)));
  const nameOf = new Map(names.map((row) => [row.id, row.name]));

  const keys = list.length === 0 ? [] : await executor
    .select({ id: businessCampaigns.id, key: sql<string>`coalesce(${businessCampaigns.attributionKey}, ${businessCampaigns.externalId})` })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, context.companyId), inArray(businessCampaigns.id, list.map((entry) => entry.campaignId))));
  const billing = await loadForecastBilling(executor, { companyId: context.companyId, asOfDay: asOf, projectIds, campaigns: keys });
  // Plan 2026-12-04 Faz 4: the last 8 weeks' snapshots of the listed campaigns, newest first.
  const history = new Map<string, BusinessForecastView["campaigns"][number]["history"]>();
  if (list.length > 0) {
    const snapshots = await executor
      .select({
        campaignId: businessForecastSnapshots.businessCampaignId,
        week: businessForecastSnapshots.measuredWeek,
        roas30: businessForecastSnapshots.roas30,
        roas365: businessForecastSnapshots.roas365Expected,
        probabilityProfit: businessForecastSnapshots.probabilityProfit,
        decision: businessForecastSnapshots.decision,
      })
      .from(businessForecastSnapshots)
      .where(and(
        eq(businessForecastSnapshots.companyId, context.companyId),
        inArray(businessForecastSnapshots.businessCampaignId, list.map((entry) => entry.campaignId)),
        gte(businessForecastSnapshots.measuredWeek, addDays(businessWeekStart(asOf), -7 * 7)),
      ))
      .orderBy(desc(businessForecastSnapshots.measuredWeek));
    for (const row of snapshots) {
      const entries = history.get(row.campaignId) ?? [];
      entries.push({ week: row.week, roas30: row.roas30, roas365: row.roas365, probabilityProfit: row.probabilityProfit, decision: row.decision });
      history.set(row.campaignId, entries);
    }
  }

  const campaigns: BusinessForecastView["campaigns"] = list
    .map((entry) => {
      const result = forecasts.get(entry.campaignId);
      return {
        campaignId: entry.campaignId,
        name: entry.name,
        projectId: entry.projectId,
        countries: result?.countries ?? [],
        spend30Cents: entry.last30SpendCents,
        installs30: result?.installs30 ?? null,
        taps30: result?.taps30 ?? null,
        forecast: result?.forecast ?? null,
        billing: billing.perCampaign.get(entry.campaignId) ?? { trials: null, trialBillingExits: null, trialGraceExits: null, graceEntries: null, billingIssueEntries: null },
        history: history.get(entry.campaignId) ?? [],
      };
    })
    .sort((a, b) => {
      const order = Number(centsToUnits(b.spend30Cents) - centsToUnits(a.spend30Cents));
      return order !== 0 ? Math.sign(order) : a.name.localeCompare(b.name, "tr");
    });
  const keywords = await loadForecastKeywords(executor, { companyId: context.companyId, asOfDay: asOf, basis, projectIds, models, ...settings });

  return {
    month: context.month,
    asOfDay: asOf,
    basis,
    settings,
    products: projectIds
      .map((projectId) => {
        const model = models.get(projectId);
        return {
          projectId,
          name: nameOf.get(projectId) ?? null,
          app: model?.app ?? null,
          countries: model ? [...model.countries.values()].sort((a, b) => (a.segment < b.segment ? -1 : 1)) : [],
          plans: model?.plans ?? { annualShare30Percent: null, weeklyMonthlyK30: null },
        };
      })
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", "tr")),
    campaigns,
    keywords: keywords.rows,
    keywordTotals: keywords.totals,
    billing: billing.total,
    adProfit: adProfitOf(campaigns, numbers.campaigns),
  };
}

/** `GET /returns/forecast` (see the file comment), in one read-only snapshot; product names a viewer may not read are hidden. */
export async function buildBusinessForecastView(
  db: Db,
  context: BusinessForecastContext,
  reader?: { actor: AuthorizationActor; viewer: FinanceViewer },
): Promise<BusinessForecastView> {
  const body = await inFinanceReadSnapshot(db, (tx) => loadBusinessForecastView(tx, context));
  if (!reader || reader.viewer.role === "owner") return body;
  const checked = await hideUnreadableProjectNames(
    db,
    { actor: reader.actor, viewer: reader.viewer, companyId: context.companyId },
    body.products.map((product) => ({ projectId: product.projectId, projectName: product.name })),
  );
  const named = new Map(checked.map((product) => [product.projectId as string, product.projectName]));
  return { ...body, products: body.products.map((product) => ({ ...product, name: named.get(product.projectId) ?? null })) };
}
