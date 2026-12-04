/**
 * Fork (finance) plan 2026-12-04, Faz 2 (doc/business-finance.md §4.12; plan
 * `doc/plans/2026-12-04-finans-roas-ltv-kampanya-analizi.md` §3, §4.3–§4.12): the 1-year forecast of an ad campaign or a
 * keyword, as an investor reads it. Pure rules; the server feeds them stored rows (`forecast.ts`).
 *
 * - **Models** (`businessForecastModel`): from the monthly cohort curves the pull keeps (`business_cohort_curves`, §8.8.8)
 *   of the whole app or one country: the multiplier from each age to 365 days, `k(a) = Σ v365 ÷ Σ v(a)` over the cohorts
 *   with both values final (method A of the plan); the value per install at 30 days of the recent cohorts (the prior of a
 *   new ad, §4.10); Adapty's own 12-month forecast over the recent cohorts' 30-day value (method C, a second opinion); and
 *   the backtest of the multipliers (§4.8): each old cohort's 365-day value forecast from its 7- and 30-day values with the
 *   other cohorts' multipliers, so the error of the method is known.
 * - **Forecast** (`businessForecast`): the entity's own value per Adapty-attributed install at 30 days (else at 7 days
 *   carried to 30 with the model's shape, else the prior alone), pulled toward the prior by how few paying subscribers it
 *   stands on (§4.5, 20 paying subscribers weigh as much as the prior), times `k(30)`, times the attribution share
 *   (Adapty installs per ad-channel install): a year's value per ad-channel install. Against today's cost of an install
 *   (the last 30 days) it is the expected 1-year return, so a bid change moves the return at once while the value stays
 *   the cohorts'. A lognormal spread combines the sampling error (its paying subscribers), the backtest error and, for the
 *   prior's share, how far a campaign strays from its country, giving an 80 % range and the probabilities of breaking
 *   even and of reaching the target in a year (§4.11). The break-even CPI (the value itself), the ceiling CPI (÷ target),
 *   the ceiling CPT, the D7/D30 returns needed, the break-even day and the decision (§4.7, K8: ≥ 70 % keep or grow;
 *   30–70 % or a CPI cut of at most 30 % improve; otherwise stop; too little data or unknown payers early) follow.
 * Annual plans (K1): the multipliers come from each cohort's real first year, in which an annual plan pays once and never
 * renews; the mix is the segment's. A campaign whose plan mix differs from its segment's is not corrected yet (its own
 * revenue by plan type is not read): the app's annual share and the weekly and monthly multiplier are shown beside it.
 * Ratios are 4-decimal strings, probabilities whole percents; amounts are 7-decimal cents.
 */
import { centsToUnits, unitsToCents } from "../money.js";
import { BUSINESS_VERDICT_SAMPLE_MINIMUMS, type BusinessCents, type BusinessDay, type BusinessRatio } from "./constants.js";

/** K2 (owner 2026-12-04): every 1 $ should bring at least 1.30 $ in a year (also covers the costs that are not ads). */
export const BUSINESS_FORECAST_TARGET_DEFAULT: BusinessRatio = "1.3000";
/** K8 (owner 2026-12-04): keep or grow at 70 % or more; under 30 % after improvements, stop. Whole percents. */
export const BUSINESS_FORECAST_KEEP_PERCENT_DEFAULT = 70;
export const BUSINESS_FORECAST_STOP_PERCENT_DEFAULT = 30;
/** A campaign that breaks even with a CPI at most this much lower is "improve" (bid down), not "stop". */
export const BUSINESS_FORECAST_IMPROVABLE_CPI_CUT = 0.3;
/** §4.5: the prior weighs as much as this many paying subscribers of the entity. */
export const BUSINESS_FORECAST_PRIOR_PAYERS = BUSINESS_VERDICT_SAMPLE_MINIMUMS.paidSubscribers;
/** Spread of one paying subscriber's revenue around the mean (coefficient of variation), for the sampling error. */
export const BUSINESS_FORECAST_PAYER_CV = 0.6;
/** Model error (log scale) while the backtest has too few cohorts to measure it. */
export const BUSINESS_FORECAST_DEFAULT_MODEL_SIGMA = 0.35;
/** How far one campaign's value per install strays from its country's (log scale), for the share the prior carries. */
export const BUSINESS_FORECAST_PRIOR_SIGMA = 0.5;
/** K6: the forecast decides once its backtest's median error is at most this (until then it stands beside the 60-day rule). */
export const BUSINESS_FORECAST_ACCEPTED_ERROR_PERCENT = 25;
/** A backtest, a multiplier and the prior need at least this many cohorts. */
export const BUSINESS_FORECAST_MIN_COHORTS = 3;
/** The prior's value per install comes from at most this many of the newest cohorts with a final 30-day value. */
export const BUSINESS_FORECAST_PRIOR_COHORTS = 3;
/** The ages of a forecast curve (days after install). */
export const BUSINESS_FORECAST_AGES = [7, 14, 30, 60, 90, 180, 270, 365] as const;
export const BUSINESS_FORECAST_DECISIONS = ["grow", "keep", "improve", "stop", "early"] as const;
export type BusinessForecastDecision = (typeof BUSINESS_FORECAST_DECISIONS)[number];
export const BUSINESS_FORECAST_CONFIDENCES = ["high", "medium", "low"] as const;
export type BusinessForecastConfidence = (typeof BUSINESS_FORECAST_CONFIDENCES)[number];
/** What the forecast stands on: the entity's 30-day value, its 7-day value, or the prior only (a new ad). */
export const BUSINESS_FORECAST_BASES = ["d30", "d7", "prior"] as const;
export type BusinessForecastBasis = (typeof BUSINESS_FORECAST_BASES)[number];
const Z80 = 1.2815515655446004;

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

/** One cohort's value at one age (a row of `business_cohort_curves`, final). */
export interface BusinessForecastCurveRow {
  cohortStart: BusinessDay;
  ageDays: number;
  /** The company's basis amount (net or gross), cents. */
  valueCents: BusinessCents;
  installs: number | null;
}

/** Adapty's 12-month forecast of one cohort, on the company's basis (a row of `business_cohort_predictions`). */
export interface BusinessForecastAdaptyRow {
  cohortStart: BusinessDay;
  valueCents: BusinessCents;
}

export interface BusinessForecastModel {
  /** `all` = the whole app, else an upper-case country code. */
  segment: string;
  /** `k(a)` for each forecast age below 365, 4 decimals; null without enough cohorts. */
  multipliers: Record<number, BusinessRatio | null>;
  /** Cohorts behind `k(30)` (those with final 30- and 365-day values). */
  multiplierCohorts: number;
  /** Value per install at 30 days of the newest cohorts (the prior of a new ad), cents; null without. */
  value30PerInstallCents: BusinessCents | null;
  priorCohorts: number;
  /** §4.8: each old cohort forecast from 7 and 30 days with the other cohorts' multipliers. */
  backtest: {
    cohorts: number;
    /** Median absolute error, whole percent; null without enough cohorts. */
    error30Percent: number | null;
    error7Percent: number | null;
    /** Log-error spread used for the forecast's range; the default while unknown. */
    sigma30: number;
    sigma7: number;
    /** K6: the 30-day forecast's median error is at most `BUSINESS_FORECAST_ACCEPTED_ERROR_PERCENT`. */
    accepted: boolean;
  };
  /** Method C: Adapty's 12-month forecast ÷ the 30-day value over the same recent cohorts; null without. */
  adaptyK30: BusinessRatio | null;
  adaptyCohorts: number;
}

const ratioText = (value: number) => (Math.round(value * 10_000) / 10_000).toFixed(4);
const num = (cents: BusinessCents) => Number(centsToUnits(cents)) / 1e7;

function byCohort(rows: readonly BusinessForecastCurveRow[]): Map<BusinessDay, Map<number, BusinessForecastCurveRow>> {
  const out = new Map<BusinessDay, Map<number, BusinessForecastCurveRow>>();
  for (const row of rows) {
    const ages = out.get(row.cohortStart) ?? new Map<number, BusinessForecastCurveRow>();
    ages.set(row.ageDays, row);
    out.set(row.cohortStart, ages);
  }
  return out;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function sd(values: readonly number[]): number {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length - 1));
}

/**
 * The model of one segment (see the file comment). `curves` are its final monthly cohort values on the company's basis;
 * `adapty` Adapty's newest 12-month forecasts of its cohorts.
 */
export function businessForecastModel(input: {
  segment: string;
  curves: readonly BusinessForecastCurveRow[];
  adapty?: readonly BusinessForecastAdaptyRow[];
}): BusinessForecastModel {
  const cohorts = byCohort(input.curves);
  const multipliers: Record<number, BusinessRatio | null> = {};
  const full = [...cohorts.values()].filter((ages) => ages.has(365));
  for (const age of BUSINESS_FORECAST_AGES) {
    if (age === 365) continue;
    let top = 0;
    let bottom = 0;
    let count = 0;
    for (const ages of full) {
      const at = ages.get(age);
      if (!at) continue;
      top += num(ages.get(365)!.valueCents);
      bottom += num(at.valueCents);
      count += 1;
    }
    multipliers[age] = count >= BUSINESS_FORECAST_MIN_COHORTS && bottom > 0 ? ratioText(top / bottom) : null;
  }

  // Backtest: leave each cohort out of the multiplier that forecasts it.
  const errors = { 30: [] as number[], 7: [] as number[] };
  const logs = { 30: [] as number[], 7: [] as number[] };
  for (const age of [30, 7] as const) {
    const usable = full.filter((ages) => ages.has(age) && num(ages.get(age)!.valueCents) > 0 && num(ages.get(365)!.valueCents) > 0);
    if (usable.length < BUSINESS_FORECAST_MIN_COHORTS + 1) continue;
    for (const left of usable) {
      let top = 0;
      let bottom = 0;
      for (const other of usable) {
        if (other === left) continue;
        top += num(other.get(365)!.valueCents);
        bottom += num(other.get(age)!.valueCents);
      }
      const forecast = num(left.get(age)!.valueCents) * (top / bottom);
      const actual = num(left.get(365)!.valueCents);
      errors[age].push(Math.abs(forecast / actual - 1));
      logs[age].push(Math.log(forecast / actual));
    }
  }
  const error30 = errors[30].length > 0 ? Math.round(median(errors[30]) * 100) : null;
  const error7 = errors[7].length > 0 ? Math.round(median(errors[7]) * 100) : null;

  // The prior: value per install at 30 days of the newest cohorts with a final 30-day value and installs.
  const recent = [...cohorts.entries()]
    .filter(([, ages]) => ages.has(30) && (ages.get(30)!.installs ?? 0) > 0)
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .slice(0, BUSINESS_FORECAST_PRIOR_COHORTS);
  let priorValue = 0n;
  let priorInstalls = 0;
  for (const [, ages] of recent) {
    priorValue += centsToUnits(ages.get(30)!.valueCents);
    priorInstalls += ages.get(30)!.installs!;
  }

  // Method C: Adapty's forecast over the 30-day value of the cohorts that have both.
  let adaptyTop = 0;
  let adaptyBottom = 0;
  let adaptyCount = 0;
  for (const row of input.adapty ?? []) {
    const at30 = cohorts.get(row.cohortStart)?.get(30);
    if (!at30 || num(at30.valueCents) <= 0) continue;
    adaptyTop += num(row.valueCents);
    adaptyBottom += num(at30.valueCents);
    adaptyCount += 1;
  }

  return {
    segment: input.segment,
    multipliers,
    multiplierCohorts: full.filter((ages) => ages.has(30)).length,
    value30PerInstallCents: recent.length > 0 && priorInstalls > 0 ? unitsToCents(priorValue / BigInt(priorInstalls)) : null,
    priorCohorts: recent.length,
    backtest: {
      cohorts: errors[30].length,
      error30Percent: error30,
      error7Percent: error7,
      sigma30: logs[30].length >= BUSINESS_FORECAST_MIN_COHORTS ? Math.max(0.05, sd(logs[30])) : BUSINESS_FORECAST_DEFAULT_MODEL_SIGMA,
      sigma7: logs[7].length >= BUSINESS_FORECAST_MIN_COHORTS ? Math.max(0.05, sd(logs[7])) : BUSINESS_FORECAST_DEFAULT_MODEL_SIGMA,
      accepted: error30 !== null && error30 <= BUSINESS_FORECAST_ACCEPTED_ERROR_PERCENT,
    },
    adaptyK30: adaptyCount > 0 && adaptyBottom > 0 ? ratioText(adaptyTop / adaptyBottom) : null,
    adaptyCohorts: adaptyCount,
  };
}

// ---------------------------------------------------------------------------
// Forecast of one entity
// ---------------------------------------------------------------------------

/** What the entity's own cohorts say at one age (a point of its return curve). */
export interface BusinessForecastPoint {
  /** Revenue ÷ spend at the age, over the install days that reached it. */
  ratio: BusinessRatio | null;
  spendCents: BusinessCents;
  installDays: number;
  /** Adapty-attributed installs and paying subscribers of those days at the age; null when unknown. */
  installs: number | null;
  paidSubscribers: number | null;
  /** Value per Adapty-attributed install at the age, cents; absent = ratio × spend ÷ installs. */
  valuePerInstallCents?: BusinessCents | null;
}

export interface BusinessForecastInput {
  /** The model whose multipliers forecast (the entity's country when it has them, else the app). */
  model: BusinessForecastModel;
  /** The model whose value per install is the prior (the country when it has recent cohorts, else the app). */
  prior: BusinessForecastModel | null;
  d7: BusinessForecastPoint | null;
  d30: BusinessForecastPoint | null;
  /**
   * Adapty-attributed installs per ad-channel install (the attribution share) on the entity's (else its country's or
   * product's) days: values per install count Adapty's installs, the cost of an install the ad channel's. Null = 1.
   */
  coverage?: number | null;
  /** The ad channel's spend, installs and taps of the current period (the CPI the bids pay now). */
  current: { spendCents: BusinessCents; installs: number | null; taps: number | null };
  targetRatio?: BusinessRatio;
  keepPercent?: number;
  stopPercent?: number;
}

export interface BusinessForecast {
  basis: BusinessForecastBasis;
  /** The segment whose multipliers forecast and whose value is the prior. */
  modelSegment: string;
  priorSegment: string | null;
  roas7: BusinessRatio | null;
  roas30: BusinessRatio | null;
  /** The 30-day return after the pull toward the prior (the forecast's starting point). */
  roas30Adjusted: BusinessRatio | null;
  /** The 1-year return: expected (median) and the 80 % range. */
  roas365: { expected: BusinessRatio | null; low: BusinessRatio | null; high: BusinessRatio | null };
  /** Method C: the adjusted 30-day return times Adapty's own 12-month ratio; a second opinion. */
  adaptyRoas365: BusinessRatio | null;
  /** The 7- and 30-day returns needed to break even (1.00) and to reach the target in a year. */
  required: { d7: { breakEven: BusinessRatio | null; target: BusinessRatio | null }; d30: { breakEven: BusinessRatio | null; target: BusinessRatio | null } };
  /** The forecast curve: the expected return at each age (the measured part included). */
  curve: Array<{ ageDays: number; ratio: BusinessRatio | null }>;
  /** Day the expected return reaches 1.00; null when it does not within 365 days. */
  breakEvenDay: number | null;
  costPerInstallCents: BusinessCents | null;
  /** A year's expected revenue per ad-channel install (the measured value carried to a year): the break-even CPI. */
  valuePerInstall365Cents: BusinessCents | null;
  /** The CPI at which a year's revenue equals the cost (ROAS 1.00) and the target (ceiling). */
  breakEvenCpiCents: BusinessCents | null;
  ceilingCpiCents: BusinessCents | null;
  /** The ceiling CPI times the tap → install rate: a bid Apple Ads takes. */
  ceilingCptCents: BusinessCents | null;
  /** Spend × (1-year return − 1): the expected profit of the current period's spend in a year. */
  expectedProfitCents: BusinessCents | null;
  /** Probabilities, whole percents: breaking even in a year, reaching the target. */
  probabilityProfit: number | null;
  probabilityTarget: number | null;
  /** How much lower the CPI must be to break even, whole percent (0 when it already does). */
  cpiCutPercent: number | null;
  confidence: BusinessForecastConfidence;
  decision: BusinessForecastDecision;
  /** What the decision stands on. */
  sample: { installDays: number; installs: number | null; paidSubscribers: number | null };
  /** K6: whether the model's backtest is good enough for the decision to lead (else it stands beside the 60-day rule). */
  accepted: boolean;
}

function parseRatio(value: BusinessRatio | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Φ(x) by Abramowitz–Stegun 7.1.26 (error below 1.5 × 10⁻⁷). */
function normalCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(x * x) / 2);
  return x >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** `cents × factor` with the factor rounded to 4 decimals, once (bigint). */
function scale(cents: BusinessCents, factor: number): BusinessCents {
  const scaled = BigInt(Math.round(factor * 10_000));
  return unitsToCents((centsToUnits(cents) * scaled) / 10_000n);
}

/** The model's multiplier from `age` to 365 days; null when it has none. */
function k(model: BusinessForecastModel, age: number): number | null {
  return age === 365 ? 1 : parseRatio(model.multipliers[age]);
}

/** The forecast of one ad campaign or keyword (see the file comment). */
export function businessForecast(input: BusinessForecastInput): BusinessForecast {
  const target = parseRatio(input.targetRatio ?? BUSINESS_FORECAST_TARGET_DEFAULT) ?? 1.3;
  const keepPercent = input.keepPercent ?? BUSINESS_FORECAST_KEEP_PERCENT_DEFAULT;
  const stopPercent = input.stopPercent ?? BUSINESS_FORECAST_STOP_PERCENT_DEFAULT;
  const k30 = k(input.model, 30);
  const k7 = k(input.model, 7);
  const coverage = input.coverage && input.coverage > 0 ? input.coverage : 1;
  const currentInstalls = input.current.installs;
  const cpi = currentInstalls && currentInstalls > 0 && num(input.current.spendCents) > 0
    ? unitsToCents(centsToUnits(input.current.spendCents) / BigInt(currentInstalls))
    : null;

  // Value per Adapty install of a point: given, else its return × its spend ÷ its installs.
  const valueOf = (point: BusinessForecastPoint | null): number | null => {
    if (!point || point.installDays <= 0) return null;
    if (point.valuePerInstallCents != null) return num(point.valuePerInstallCents);
    const ratio = parseRatio(point.ratio);
    return ratio !== null && point.installs && point.installs > 0 ? (ratio * num(point.spendCents)) / point.installs : null;
  };
  // The entity's own value per install at 30 days: measured, else its 7-day value carried with the model's shape.
  let basis: BusinessForecastBasis = "prior";
  let own: number | null = null;
  let point: BusinessForecastPoint | null = null;
  const v30 = valueOf(input.d30);
  const v7 = valueOf(input.d7);
  if (v30 !== null) {
    basis = "d30";
    own = v30;
    point = input.d30;
  } else if (v7 !== null && k7 !== null && k30 !== null) {
    basis = "d7";
    own = v7 * (k7 / k30);
    point = input.d7;
  }
  // §4.5: pulled toward the prior (the country's or app's value per install) by how few payers it stands on; with the
  // payers unknown the own value stands alone and decides nothing.
  const priorValue = input.prior?.value30PerInstallCents != null ? num(input.prior.value30PerInstallCents) : null;
  const payers = point?.paidSubscribers ?? null;
  const weight = own === null ? 0 : priorValue === null || payers === null ? 1 : payers / (payers + BUSINESS_FORECAST_PRIOR_PAYERS);
  const value30 = own === null ? priorValue : priorValue === null ? own : weight * own + (1 - weight) * priorValue;
  // A year's value per ad-channel install, against what an install costs now.
  const value365 = value30 !== null && k30 !== null ? value30 * k30 * coverage : null;
  const expected = value365 !== null && cpi !== null ? value365 / num(cpi) : null;

  const modelSigma = basis === "d7" ? input.model.backtest.sigma7 : input.model.backtest.sigma30;
  const effectivePayers = (own === null ? 0 : payers ?? 0) + (priorValue !== null ? BUSINESS_FORECAST_PRIOR_PAYERS : 0);
  const samplingSigma = effectivePayers > 0 ? Math.sqrt((1 + BUSINESS_FORECAST_PAYER_CV ** 2) / effectivePayers) : 1;
  const priorSigma = priorValue !== null ? (1 - weight) * BUSINESS_FORECAST_PRIOR_SIGMA : 0;
  const sigma = Math.sqrt(samplingSigma ** 2 + modelSigma ** 2 + priorSigma ** 2);
  const above = (threshold: number) =>
    expected === null || expected <= 0 ? null : Math.round((1 - normalCdf((Math.log(threshold) - Math.log(expected)) / sigma)) * 100);
  const probabilityProfit = above(1);
  const probabilityTarget = above(target);

  const curve = BUSINESS_FORECAST_AGES.map((age) => {
    const ka = k(input.model, age);
    return { ageDays: age, ratio: expected !== null && ka !== null && ka > 0 ? ratioText(expected / ka) : null };
  });
  // The first age the expected return reaches 1.00, interpolated linearly from the age before it.
  let breakEvenDay: number | null = null;
  let previous: { ageDays: number; ratio: number } | null = null;
  for (const at of curve) {
    const ratio = parseRatio(at.ratio);
    if (ratio === null) {
      previous = null;
      continue;
    }
    if (ratio >= 1) {
      breakEvenDay = previous === null
        ? at.ageDays
        : Math.ceil(previous.ageDays + ((1 - previous.ratio) / (ratio - previous.ratio)) * (at.ageDays - previous.ageDays));
      break;
    }
    previous = { ageDays: at.ageDays, ratio };
  }

  const cents = (value: number) => unitsToCents(BigInt(Math.round(value * 1e7)));
  const tapRate = input.current.taps && input.current.taps > 0 && currentInstalls !== null
    ? Math.min(1, currentInstalls / input.current.taps)
    : null;
  const ceilingCpi = value365 !== null ? value365 / target : null;
  const expectedProfit = expected !== null ? scale(input.current.spendCents, expected - 1) : null;
  const cpiCut = expected === null ? null : expected >= 1 ? 0 : Math.round((1 - expected) * 100);

  const minimums = BUSINESS_VERDICT_SAMPLE_MINIMUMS;
  const enough = basis !== "prior" && point !== null && point.installDays >= minimums.installDays
    && point.installs !== null && point.installs >= minimums.installs
    && point.paidSubscribers !== null && point.paidSubscribers >= minimums.paidSubscribers;
  let decision: BusinessForecastDecision = "early";
  if (enough && probabilityProfit !== null) {
    if (probabilityProfit >= keepPercent) decision = probabilityTarget !== null && probabilityTarget >= keepPercent ? "grow" : "keep";
    else if (probabilityProfit < stopPercent && (cpiCut ?? 100) > BUSINESS_FORECAST_IMPROVABLE_CPI_CUT * 100) decision = "stop";
    else decision = "improve";
  }
  const confidence: BusinessForecastConfidence = enough && (payers ?? 0) >= 50 && point!.installDays >= 30 && input.model.backtest.accepted
    ? "high"
    : enough ? "medium" : "low";
  const required = (age: number) => {
    const ka = k(input.model, age);
    return ka === null ? { breakEven: null, target: null } : { breakEven: ratioText(1 / ka), target: ratioText(target / ka) };
  };
  const adjusted = expected !== null && k30 !== null && k30 > 0 ? expected / k30 : null;
  return {
    basis,
    modelSegment: input.model.segment,
    priorSegment: input.prior?.segment ?? null,
    roas7: input.d7?.ratio ?? null,
    roas30: input.d30?.ratio ?? null,
    roas30Adjusted: adjusted === null ? null : ratioText(adjusted),
    roas365: {
      expected: expected === null ? null : ratioText(expected),
      low: expected === null ? null : ratioText(expected * Math.exp(-Z80 * sigma)),
      high: expected === null ? null : ratioText(expected * Math.exp(Z80 * sigma)),
    },
    adaptyRoas365: adjusted !== null && input.model.adaptyK30 !== null ? ratioText(adjusted * Number(input.model.adaptyK30)) : null,
    required: { d7: required(7), d30: required(30) },
    curve,
    breakEvenDay,
    costPerInstallCents: cpi,
    valuePerInstall365Cents: value365 === null ? null : cents(value365),
    breakEvenCpiCents: value365 === null ? null : cents(value365),
    ceilingCpiCents: ceilingCpi === null ? null : cents(ceilingCpi),
    ceilingCptCents: ceilingCpi === null || tapRate === null ? null : cents(ceilingCpi * tapRate),
    expectedProfitCents: expectedProfit,
    probabilityProfit,
    probabilityTarget,
    cpiCutPercent: cpiCut,
    confidence,
    decision,
    sample: { installDays: point?.installDays ?? 0, installs: point?.installs ?? null, paidSubscribers: payers },
    accepted: input.model.backtest.accepted,
  };
}

