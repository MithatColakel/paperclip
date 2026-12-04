/**
 * Fork (finance): returns (doc §4.4), verdicts (§4.5), the total picture (§4.6), the campaign funnel (§4.7) and
 * Paperclip campaign money (§4.9). Inputs are plain objects with cents strings. Public through
 * `../business-finance.ts`.
 */
import { MONEY_SCALE, centsToUnits, unitsToCents, type MoneyInput } from "../money.js";
import type { BusinessPnlRow } from "./calc-pnl.js";
import type { BusinessSubscriberGain } from "./calc-subscribers.js";
import {
  BUSINESS_FUNNEL_STEPS, BUSINESS_LEDGER_CATEGORY_KEYS, BUSINESS_RETURN_AGES, BUSINESS_RETURN_LOOKBACK_DAYS, BUSINESS_VERDICT_SAMPLE_MINIMUMS,
  businessCategoryMeta,
  type BusinessCents, type BusinessDay, type BusinessFunnelStepKey, type BusinessLedgerCategory, type BusinessMonth,
  type BusinessPercent, type BusinessRatio, type BusinessVerdict,
} from "./constants.js";
import { addTo, countUnits, inView, isBasisSubscriptionCategory, maxDay } from "./internal/calc.js";
import { ceilDiv, scaledToDecimal, unitsPercent, unitsRatio } from "./internal/decimal.js";
import { compareDecimal, roundDiv } from "./money.js";
import type { BusinessIncomeBasis, BusinessVerdictRule } from "./settings.js";
import { addDays, businessMonthDays, dayDiff, isCurrentBusinessMonth } from "./time.js";

// §4.4 Returns -----------------------------------------------------------------

export interface BusinessCohortInput {
  /** Campaign (or any grouping key); rows of several campaigns give the aggregate curve. */
  campaignId?: string | null;
  installDay: BusinessDay;
  ageDays: number;
  netCents: MoneyInput;
  grossCents: MoneyInput;
  /**
   * Fork (finance, 2026-12-04): Adapty's installs of the cohort's install day (the same on each of its ages) and its paying
   * subscribers at this age; absent on rows written before Adapty sent them. The curve sums them per age (§4.5's sample).
   */
  installs?: number | null;
  paidSubscribers?: number | null;
}
export interface BusinessSpendInput {
  campaignId?: string | null;
  /** Install day = the day of the ad spend. */
  day: BusinessDay;
  usdCents: MoneyInput;
}
export interface BusinessReturnCurvePoint {
  ageDays: number;
  ratio: BusinessRatio | null;
  basisSpendCents: BusinessCents;
  /**
   * Fork (finance, owner 2026-12-03 "başlangıç tarihini de görmek istiyoruz"): the first and the last install day this
   * age counts (days with spend in the window that reached the age and have a cohort row); null when it counts none.
   * Optional: curves built before the field existed (and test fixtures) leave it out.
   */
  installFromDay?: BusinessDay | null;
  installThroughDay?: BusinessDay | null;
  /**
   * Fork (finance, owner 2026-12-04, §4.5 sample): how many install days the age counts, and the Adapty installs and
   * paying subscribers of those days at this age (null when none of their cohort rows carries the count). Optional:
   * curves built before the fields existed (and test fixtures) leave them out.
   */
  dayCount?: number;
  installs?: number | null;
  paidSubscribers?: number | null;
}
/**
 * §4.4: r(N) = Σ rev(d, N) ÷ Σ spend(d) over install days with spend inside the lookback window that reached age N
 * and have a cohort row. A matured day without a row is left out of both sums and flags the curve `incomplete`.
 * Several campaigns' rows give the aggregate (summed revenue ÷ summed spend, never an average of ratios).
 *
 * Fork (finance, 2026-12-03): `window` replaces the lookback with the install days a person picked (the campaign
 * panel's "Tarih aralığı"); an age still counts only the days that reached it by `asOfDay`. Each point names the first
 * and the last install day it counted.
 */
export function returnCurve(input: {
  cohorts: readonly BusinessCohortInput[];
  spend: readonly BusinessSpendInput[];
  asOfDay: BusinessDay;
  basis: BusinessIncomeBasis;
  lookbackDays?: number;
  ages?: readonly number[];
  window?: { fromDay: BusinessDay; throughDay: BusinessDay } | null;
}): { curve: BusinessReturnCurvePoint[]; incomplete: boolean } {
  const lookback = input.lookbackDays ?? BUSINESS_RETURN_LOOKBACK_DAYS;
  const ages: readonly number[] = input.ages ?? BUSINESS_RETURN_AGES;
  const windowStart = input.window ? input.window.fromDay : addDays(input.asOfDay, -(lookback - 1));
  const windowEnd = input.window && input.window.throughDay < input.asOfDay ? input.window.throughDay : input.asOfDay;
  const keyOf = (campaignId: string | null | undefined, day: BusinessDay) => `${campaignId ?? ""}|${day}`;
  const spendByKey = new Map<string, { day: BusinessDay; units: bigint }>();
  for (const row of input.spend) {
    const key = keyOf(row.campaignId, row.day);
    const entry = spendByKey.get(key) ?? { day: row.day, units: 0n };
    entry.units += centsToUnits(row.usdCents);
    spendByKey.set(key, entry);
  }
  const revenue = new Map<string, bigint>();
  // Fork (finance, 2026-12-04): the cohort rows' Adapty installs and paying subscribers per install day and age (§4.5 sample).
  const counts = new Map<string, { installs: number | null; paid: number | null }>();
  const addCount = (total: number | null, value: number | null | undefined) =>
    value === null || value === undefined || !Number.isFinite(value) ? total : (total ?? 0) + value;
  for (const cohort of input.cohorts) {
    const key = `${keyOf(cohort.campaignId, cohort.installDay)}|${cohort.ageDays}`;
    addTo(revenue, key, centsToUnits(input.basis === "gross" ? cohort.grossCents : cohort.netCents));
    const count = counts.get(key) ?? { installs: null, paid: null };
    counts.set(key, { installs: addCount(count.installs, cohort.installs), paid: addCount(count.paid, cohort.paidSubscribers) });
  }
  let incomplete = false;
  const curve = ages.map((ageDays): BusinessReturnCurvePoint => {
    let revenueSum = 0n;
    let spendSum = 0n;
    let fromDay: BusinessDay | null = null;
    let throughDay: BusinessDay | null = null;
    let dayCount = 0;
    let installs: number | null = null;
    let paidSubscribers: number | null = null;
    for (const [key, entry] of spendByKey) {
      if (entry.units <= 0n || entry.day < windowStart || entry.day > windowEnd || dayDiff(input.asOfDay, entry.day) < ageDays) continue;
      const value = revenue.get(`${key}|${ageDays}`);
      if (value === undefined) {
        incomplete = true;
        continue;
      }
      revenueSum += value;
      spendSum += entry.units;
      dayCount += 1;
      const count = counts.get(`${key}|${ageDays}`);
      installs = addCount(installs, count?.installs);
      paidSubscribers = addCount(paidSubscribers, count?.paid);
      if (fromDay === null || entry.day < fromDay) fromDay = entry.day;
      if (throughDay === null || entry.day > throughDay) throughDay = entry.day;
    }
    return {
      ageDays,
      ratio: unitsRatio(revenueSum, spendSum, 4),
      basisSpendCents: unitsToCents(spendSum),
      installFromDay: fromDay,
      installThroughDay: throughDay,
      dayCount,
      installs,
      paidSubscribers,
    };
  });
  return { curve, incomplete };
}

/** Fork (finance, owner 2026-12-04): what a value at the verdict age stands on (§4.5 sample). */
export interface BusinessVerdictSample {
  /** Install days the value counts. */
  installDays: number;
  /** Adapty installs of those days; null when their cohort rows carry no count. */
  installs: number | null;
  /** Paying subscribers of those days at the verdict age; null when their cohort rows carry no count. */
  paidSubscribers: number | null;
}
export type BusinessVerdictSampleMinimums = { installDays: number; installs: number; paidSubscribers: number };
/** The sample of a curve point (its install days, installs and paying subscribers); null for a point without one. */
export function verdictSampleOf(point: Pick<BusinessReturnCurvePoint, "dayCount" | "installs" | "paidSubscribers"> | undefined): BusinessVerdictSample | null {
  if (!point || point.dayCount === undefined) return null;
  return { installDays: point.dayCount, installs: point.installs ?? null, paidSubscribers: point.paidSubscribers ?? null };
}
/**
 * Fork (finance, owner 2026-12-04, plan K2): whether a value is too thin for a verdict: fewer install days, installs or
 * paying subscribers than the minimums. The sample is judged where its cohort rows carry Adapty's counts (every Adapty
 * row since phase 2 does; checked in production 2026-12-04); rows without any count (another provider's, or synthetic)
 * are not judged, and a single count the rows lack is not judged either.
 */
export function verdictSampleShort(
  sample: BusinessVerdictSample,
  minimums: BusinessVerdictSampleMinimums = BUSINESS_VERDICT_SAMPLE_MINIMUMS,
): boolean {
  if (sample.installs === null && sample.paidSubscribers === null) return false;
  return sample.installDays < minimums.installDays
    || (sample.installs !== null && sample.installs < minimums.installs)
    || (sample.paidSubscribers !== null && sample.paidSubscribers < minimums.paidSubscribers);
}
/** The curve's ratio at one age (for example `adReturn30`), or null. */
export function returnRatioAt(curve: ReadonlyArray<{ ageDays: number; ratio: string | null }>, ageDays: number): BusinessRatio | null {
  return curve.find((point) => point.ageDays === ageDays)?.ratio ?? null;
}
export interface BusinessPayback {
  /** First whole day the interpolated ratio reaches 1,00; null = "60 günde dönmüyor". */
  day: number | null;
  /** Interpolated day with two decimals. */
  exact: string | null;
}
/** §4.4: walk (0, 0), (7, r7), (14, r14) … skipping nulls; in the first segment with r0 < 1 ≤ r1 interpolate linearly. */
export function paybackDay(curve: ReadonlyArray<{ ageDays: number; ratio: string | null }>): BusinessPayback {
  const one = MONEY_SCALE;
  let a0 = 0n;
  let r0 = 0n;
  for (const point of [...curve].sort((a, b) => a.ageDays - b.ageDays)) {
    if (point.ratio === null) continue;
    const a1 = BigInt(point.ageDays);
    const r1 = centsToUnits(point.ratio);
    if (r0 < one && r1 >= one) {
      const numerator = a0 * (r1 - r0) + (a1 - a0) * (one - r0);
      const denominator = r1 - r0;
      return { day: Number(ceilDiv(numerator, denominator)), exact: scaledToDecimal(roundDiv(numerator * 100n, denominator), 2) };
    }
    a0 = a1;
    r0 = r1;
  }
  return { day: null, exact: null };
}

// §4.5 Verdicts ----------------------------------------------------------------

export interface BusinessVerdictResult {
  verdict: BusinessVerdict;
  /** When an early campaign can get its first verdict (null once that day passed, or for a verdict). */
  verdictFrom: BusinessDay | null;
  /** asOfDay − startDay + 1. */
  ageDays: number;
  /**
   * Fork (finance, owner 2026-12-04): set when the verdict is "early" only because the value at the verdict age stands on
   * too few install days, installs or paying subscribers ("veri az", §4.5 sample); what the value stands on.
   */
  sample?: BusinessVerdictSample;
}
/**
 * §4.5: early while younger than `earlyAgeDays`, while lifetime spend is below `earlySpendMinCents`, or while the
 * ratio at `verdictDays` is null; otherwise profitable ≥ profitableMin > borderline ≥ borderlineMin > losing
 * (inclusive). `startDay` is the first day with spend (a Paperclip campaign: its start date).
 */
export function verdictFor(input: {
  ratio: string | null;
  startDay: BusinessDay | null;
  asOfDay: BusinessDay;
  lifetimeSpendCents: MoneyInput;
  rule: BusinessVerdictRule;
  /**
   * Fork (finance, owner 2026-12-04): what the ratio stands on; a thin value (`verdictSampleShort`) gives no verdict:
   * "early" with `sample`. Callers without a cohort sample (areas, Paperclip campaigns) leave it out.
   */
  sample?: BusinessVerdictSample | null;
  sampleMinimums?: BusinessVerdictSampleMinimums;
}): BusinessVerdictResult {
  const { rule } = input;
  const ageDays = input.startDay === null ? 0 : Math.max(0, dayDiff(input.asOfDay, input.startDay) + 1);
  const early = input.startDay === null
    || ageDays < rule.earlyAgeDays
    || centsToUnits(input.lifetimeSpendCents) < centsToUnits(rule.earlySpendMinCents)
    || input.ratio === null;
  if (early || input.ratio === null) {
    let verdictFrom: BusinessDay | null = null;
    if (input.startDay !== null) {
      const ready = maxDay(addDays(input.startDay, rule.earlyAgeDays - 1), addDays(input.startDay, rule.verdictDays));
      verdictFrom = ready > input.asOfDay ? ready : null;
    }
    return { verdict: "early", verdictFrom, ageDays };
  }
  if (input.sample && verdictSampleShort(input.sample, input.sampleMinimums)) {
    return { verdict: "early", verdictFrom: null, ageDays, sample: input.sample };
  }
  const verdict: BusinessVerdict = compareDecimal(input.ratio, rule.profitableMin) >= 0 ? "profitable"
    : compareDecimal(input.ratio, rule.borderlineMin) >= 0 ? "borderline" : "losing";
  return { verdict, verdictFrom: null, ageDays };
}
/**
 * Fork (finance, phase 2): §4.6 rows without ads (areas measured by the total method). The product's total ratio stands
 * for the row's ratio and, like a 60-day value, counts once the area's first spend is `verdictDays` days old (the age at
 * which a campaign's first cohort reaches `verdictDays`), so these rows also stay "Erken" until then (owner,
 * 2026-11-28: the first verdict comes at day 60) and `verdictFrom` names the day the ratio starts to count.
 */
export function totalMethodVerdict(input: {
  totalRatio: string | null;
  startDay: BusinessDay | null;
  asOfDay: BusinessDay;
  lifetimeSpendCents: MoneyInput;
  rule: BusinessVerdictRule;
}): BusinessVerdictResult {
  const counts = input.startDay !== null && dayDiff(input.asOfDay, input.startDay) >= input.rule.verdictDays;
  return verdictFor({
    ratio: counts ? input.totalRatio : null,
    startDay: input.startDay,
    asOfDay: input.asOfDay,
    lifetimeSpendCents: input.lifetimeSpendCents,
    rule: input.rule,
  });
}
/** "3 Kârlı · 1 Sınırda · 1 Zararda · 3 Erken". */
export function countVerdicts(verdicts: Iterable<BusinessVerdict>): Record<BusinessVerdict, number> {
  const counts: Record<BusinessVerdict, number> = { profitable: 0, borderline: 0, losing: 0, early: 0 };
  for (const verdict of verdicts) counts[verdict] += 1;
  return counts;
}

// §4.6 Total picture -------------------------------------------------------------

export interface BusinessTotalPicture {
  ad: { subscribers: number; incomeCents: BusinessCents };
  organic: { subscribers: number; incomeCents: BusinessCents };
  unknown: { subscribers: number; incomeCents: BusinessCents };
  newIncomeCents: BusinessCents;
  newSubscribers: number;
  /** ad_spend + creative + store_page + content of M. */
  marketingSpendCents: BusinessCents;
  adSpendCents: BusinessCents;
  /** Σ new income ÷ marketing spend ("1,29 $"). */
  ratio: BusinessRatio | null;
  /** New income (ad) ÷ ad spend. */
  adRatio: BusinessRatio | null;
  adSharePercent: BusinessPercent | null;
  organicSharePercent: BusinessPercent | null;
  unknownSharePercent: BusinessPercent | null;
  /** "Ay bitmedi; bu abonelerin geliri 60 güne kadar artar". */
  monthOpen: boolean;
}
/** §4.6 for every product (no `projectId`) or one product. */
export function totalPicture(input: {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  incomeBasis: BusinessIncomeBasis;
  rows: ReadonlyArray<Pick<BusinessPnlRow, "day" | "category" | "usdCents" | "projectId" | "subscriptionKind" | "acquisition">>;
  newSubscribers: readonly BusinessSubscriberGain[];
  projectId?: string;
}): BusinessTotalPicture {
  const view = businessMonthDays(input.month, input.asOfDay);
  const inScope = (projectId: string | null) => input.projectId === undefined || projectId === input.projectId;
  const income = { ad: 0n, organic: 0n, unknown: 0n };
  let marketing = 0n;
  let adSpend = 0n;
  for (const row of input.rows) {
    if (!inView(row.day, view) || !inScope(row.projectId)) continue;
    const amount = centsToUnits(row.usdCents);
    if (row.subscriptionKind === "new" && isBasisSubscriptionCategory(row.category, input.incomeBasis)) {
      if (row.acquisition === "ad") income.ad += amount;
      else if (row.acquisition === "organic") income.organic += amount;
      else income.unknown += amount;
    }
    if (businessCategoryMeta(row.category).marketing === true) marketing += amount;
    if (row.category === "ad_spend") adSpend += amount;
  }
  const subscribers = { ad: 0, organic: 0, unknown: 0 };
  for (const gain of input.newSubscribers) {
    if (!inView(gain.day, view) || !inScope(gain.projectId)) continue;
    if (gain.acquisition === "ad") subscribers.ad += gain.value;
    else if (gain.acquisition === "organic") subscribers.organic += gain.value;
    else subscribers.unknown += gain.value;
  }
  const newIncome = income.ad + income.organic + income.unknown;
  const allSubscribers = subscribers.ad + subscribers.organic + subscribers.unknown;
  const share = (part: number) => unitsPercent(countUnits(part), countUnits(allSubscribers), 0);
  return {
    ad: { subscribers: subscribers.ad, incomeCents: unitsToCents(income.ad) },
    organic: { subscribers: subscribers.organic, incomeCents: unitsToCents(income.organic) },
    unknown: { subscribers: subscribers.unknown, incomeCents: unitsToCents(income.unknown) },
    newIncomeCents: unitsToCents(newIncome),
    newSubscribers: allSubscribers,
    marketingSpendCents: unitsToCents(marketing),
    adSpendCents: unitsToCents(adSpend),
    ratio: unitsRatio(newIncome, marketing, 4),
    adRatio: unitsRatio(income.ad, adSpend, 4),
    adSharePercent: share(subscribers.ad),
    organicSharePercent: share(subscribers.organic),
    unknownSharePercent: share(subscribers.unknown),
    monthOpen: isCurrentBusinessMonth(input.month, input.asOfDay),
  };
}

// §4.7 Campaign funnel ------------------------------------------------------------

export interface BusinessFunnelInput {
  id: string;
  channel: string;
  /** Spend of C in M. */
  spendCents: MoneyInput;
  /** Σ ad_taps, Σ ad_installs (device rows of M). */
  taps: number;
  downloads: number;
  /** Σ trials_started_by_install, Σ new_paid_by_install (Adapty, install day in M). */
  trials: number;
  paid: number;
  /** The campaign is early by age: its paid step is still pending ("denemeler sürüyor"). */
  early: boolean;
}
export interface BusinessFunnelStep {
  step: BusinessFunnelStepKey;
  count: number | null;
  /** Conversion from the previous step (none for the tap step). */
  ratePercent: BusinessPercent | null;
  /** Spend ÷ count. */
  costCents: BusinessCents | null;
  weak: boolean;
  pending: boolean;
}
type Fraction = { numerator: bigint; denominator: bigint };
function fraction(numerator: bigint, denominator: bigint): Fraction | null {
  return denominator > 0n ? { numerator, denominator } : null;
}
function compareFractions(a: Fraction, b: Fraction): number {
  const left = a.numerator * b.denominator;
  const right = b.numerator * a.denominator;
  return left < right ? -1 : left > right ? 1 : 0;
}
/**
 * §4.7 per campaign. Weak step (strict plan rule): step 0 when C's cost per tap is higher than the highest of the
 * other campaigns of the same channel with spend in M; steps 1–3 when C's rate is lower than the lowest of the
 * others. Pending values are ignored; at least one other campaign must have a value.
 */
export function funnelFor(campaigns: readonly BusinessFunnelInput[]): Record<string, BusinessFunnelStep[]> {
  const values = campaigns.map((campaign) => {
    const spend = centsToUnits(campaign.spendCents);
    const counts = [campaign.taps, campaign.downloads, campaign.trials, campaign.paid].map(countUnits);
    return {
      campaign,
      spend,
      counts,
      steps: [
        fraction(spend, counts[0]),
        fraction(counts[1], counts[0]),
        fraction(counts[2], counts[1]),
        campaign.early ? null : fraction(counts[3], counts[2]),
      ],
    };
  });
  const result: Record<string, BusinessFunnelStep[]> = {};
  for (const entry of values) {
    const others = values.filter((other) => other.campaign.id !== entry.campaign.id && other.campaign.channel === entry.campaign.channel && other.spend > 0n);
    result[entry.campaign.id] = BUSINESS_FUNNEL_STEPS.map((step, index): BusinessFunnelStep => {
      const pending = index === 3 && entry.campaign.early;
      const own = entry.steps[index];
      const otherValues = others.map((other) => other.steps[index]).filter((value): value is Fraction => value !== null);
      let weak = false;
      if (own !== null && otherValues.length > 0) {
        weak = index === 0
          ? otherValues.every((other) => compareFractions(own, other) > 0)
          : otherValues.every((other) => compareFractions(own, other) < 0);
      }
      const count = entry.counts[index];
      return {
        step,
        count: Number(count),
        ratePercent: index === 0 || pending ? null : unitsPercent(count, entry.counts[index - 1], 4),
        costCents: pending || count === 0n ? null : unitsToCents(roundDiv(entry.spend, count)),
        weak,
        pending,
      };
    });
  }
  return result;
}

// §4.9 Paperclip campaign money (phase 2) ------------------------------------------

/**
 * Baseline: the average daily new-subscription revenue of the 7 days before the campaign starts, over the days of them
 * that have data (`dataDays`: days the products' source delivered; one without income counts as 0). Fork (finance)
 * review 2 #10: never divided by 7 regardless, so days before a source's first data never read as days without income;
 * null when none of the 7 days has data.
 */
export function campaignBaselinePerDay(
  rows: ReadonlyArray<{ day: BusinessDay; usdCents: MoneyInput }>,
  startDay: BusinessDay,
  dataDays: Iterable<BusinessDay>,
): BusinessCents | null {
  const from = addDays(startDay, -7);
  const days = new Set([...dataDays].filter((day) => day >= from && day < startDay));
  if (days.size === 0) return null;
  let total = 0n;
  for (const row of rows) if (days.has(row.day)) total += centsToUnits(row.usdCents);
  return unitsToCents(roundDiv(total, BigInt(days.size)));
}
export interface BusinessCampaignMoneyCalc {
  totalCostCents: BusinessCents;
  budgetUsePercent: BusinessPercent | null;
  budgetLeftCents: BusinessCents | null;
  revenueCents: BusinessCents;
  /** Always estimated. */
  extraCents: BusinessCents | null;
  ratio: BusinessRatio | null;
  extraRatio: BusinessRatio | null;
  /** First campaign day (day 1 = start) whose cumulative revenue reaches the total cost. */
  paybackDay: number | null;
  verdict: BusinessVerdictResult;
}
/**
 * §4.9 baseline rows (Fork, phase 2): the ledger categories of new-subscription income under the basis (net: the four
 * subscription lines; gross: customers paid), read with `subscription_kind = 'new'`, the rule `totalPicture` applies.
 */
export function businessBasisIncomeCategories(basis: BusinessIncomeBasis): BusinessLedgerCategory[] {
  return BUSINESS_LEDGER_CATEGORY_KEYS.filter((category) => isBasisSubscriptionCategory(category, basis));
}
/**
 * §4.9: cost = manual rows + the campaign tasks' agent cost (never added to an area or to the P&L again) + the spend of
 * the ad campaigns linked to it (`adCents`, phase 2: part of the cost and the verdict, never of the budget use, because a
 * campaign budget pays for preparation and ad spend has its area's budget); revenue = the campaign screens' revenue per
 * day; extra = Σ (revenue − baseline); verdict by §4.5 with the total cost as spend (a flat ratio counts only once the
 * campaign is `verdictDays` old). Days with `cents: null` (not delivered yet, or after `asOfDay`) count nowhere; while no
 * day is measured, the ratios and the extra are null (no revenue data is not a ratio of 0).
 */
export function campaignMoney(input: {
  manualCents: MoneyInput;
  agentCents: MoneyInput;
  adCents?: MoneyInput;
  budgetCents: MoneyInput | null;
  dailyRevenue: ReadonlyArray<{ day: BusinessDay; cents: MoneyInput | null }>;
  baselinePerDayCents: MoneyInput | null;
  startDay: BusinessDay | null;
  asOfDay: BusinessDay;
  rule: BusinessVerdictRule;
}): BusinessCampaignMoneyCalc {
  const preparation = centsToUnits(input.manualCents) + centsToUnits(input.agentCents);
  const cost = preparation + (input.adCents === undefined ? 0n : centsToUnits(input.adCents));
  const days = input.dailyRevenue
    .filter((entry): entry is { day: BusinessDay; cents: MoneyInput } => entry.cents !== null && entry.day <= input.asOfDay)
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  const startDay = input.startDay ?? days[0]?.day ?? null;
  const baseline = input.baselinePerDayCents === null ? null : centsToUnits(input.baselinePerDayCents);
  let revenue = 0n;
  let extra = 0n;
  let payback: number | null = null;
  for (const entry of days) {
    const amount = centsToUnits(entry.cents);
    revenue += amount;
    if (baseline !== null) extra += amount - baseline;
    if (payback === null && cost > 0n && revenue >= cost && startDay !== null) payback = dayDiff(entry.day, startDay) + 1;
  }
  const budget = input.budgetCents === null ? null : centsToUnits(input.budgetCents);
  const measured = days.length > 0;
  const flatRatio = measured ? unitsRatio(revenue, cost, 4) : null;
  const verdictAge = startDay === null ? 0 : dayDiff(input.asOfDay, startDay) + 1;
  return {
    totalCostCents: unitsToCents(cost),
    budgetUsePercent: budget === null ? null : unitsPercent(preparation, budget, 0),
    budgetLeftCents: budget === null ? null : unitsToCents(budget - preparation),
    revenueCents: unitsToCents(revenue),
    extraCents: baseline === null || !measured ? null : unitsToCents(extra),
    ratio: flatRatio,
    extraRatio: baseline === null || !measured ? null : unitsRatio(extra, cost, 4),
    paybackDay: payback,
    verdict: verdictFor({
      ratio: verdictAge >= input.rule.verdictDays ? flatRatio : null,
      startDay,
      asOfDay: input.asOfDay,
      lifetimeSpendCents: unitsToCents(cost),
      rule: input.rule,
    }),
  };
}
