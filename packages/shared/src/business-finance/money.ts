/**
 * Fork (finance): money helpers (doc §3.2). Amounts are cents strings with 7 decimals; arithmetic uses the bigint
 * units of `../money.ts` (1 unit = 10^-7 cent), rounded once, half away from zero. No floating point touches an
 * amount. Public through `../business-finance.ts`.
 */
import { MONEY_SCALE, centsToUnits, unitsToCents, type MoneyInput } from "../money.js";
import type { BusinessCents, BusinessPercent, BusinessRatio } from "./constants.js";
import {
  MAJOR_AMOUNT, RATE_TEXT, absBig, assertPlaces, parseDecimal, pow10, roundDiv, unitsPercent, unitsRatio,
} from "./internal/decimal.js";
// Public here; defined with the other bigint helpers in internal/decimal.ts.
export { roundDiv } from "./internal/decimal.js";

const RATE_DECIMALS = 12;
const RATE_SCALE = 10n ** 12n;

/** Major-unit decimal (`^\d{1,12}(\.\d{1,6})?$`) → cents of that currency; refuses anything else. */
export function majorToCents(major: string): BusinessCents {
  if (typeof major !== "string" || !MAJOR_AMOUNT.test(major)) {
    throw new Error("Amount must be a non-negative decimal with at most 12 digits and 6 decimals");
  }
  return unitsToCents(centsToUnits(major) * 100n);
}

function rateToScaled(rate: string): bigint {
  if (typeof rate !== "string" || !RATE_TEXT.test(rate)) throw new Error("Rate must be a non-negative decimal with at most 12 decimals");
  const { digits, scale } = parseDecimal(rate);
  return digits * pow10(RATE_DECIMALS - scale);
}
/** `cents × rate` (rate ≤ 12 decimals), rounded once. FX: USD cents = amount cents × USD per unit (§3.5). */
export function multiplyCentsByRate(cents: MoneyInput, rate: string): BusinessCents {
  return unitsToCents(roundDiv(centsToUnits(cents) * rateToScaled(rate), RATE_SCALE));
}
/** `cents × numerator ÷ denominator`, rounded once (pace × remaining days ÷ 7). */
export function scaleCents(cents: MoneyInput, numerator: bigint, denominator: bigint): BusinessCents {
  return unitsToCents(roundDiv(centsToUnits(cents) * numerator, denominator));
}

/** Exact `numerator ÷ denominator` rounded once to `places` decimals; null when the denominator is 0. */
export function ratio(numerator: MoneyInput, denominator: MoneyInput, places = 4): BusinessRatio | null {
  assertPlaces(places);
  return unitsRatio(centsToUnits(numerator), centsToUnits(denominator), places);
}
/** Exact comparison of two decimal strings (thresholds, ratios, rates). */
export function compareDecimal(a: string, b: string): -1 | 0 | 1 {
  const left = parseDecimal(a);
  const right = parseDecimal(b);
  const scale = Math.max(left.scale, right.scale);
  const l = left.digits * pow10(scale - left.scale);
  const r = right.digits * pow10(scale - right.scale);
  return l < r ? -1 : l > r ? 1 : 0;
}
/** `part ÷ whole × 100`, rounded once to `places` decimals; null when `whole` is 0. Counts may be numbers. */
export function percent(part: MoneyInput, whole: MoneyInput, places = 0): BusinessPercent | null {
  assertPlaces(places);
  return unitsPercent(centsToUnits(part), centsToUnits(whole), places);
}
/** `(current − previous) ÷ |previous| × 100`, rounded once; null when `previous` is 0. */
export function changePercent(current: MoneyInput, previous: MoneyInput, places = 0): BusinessPercent | null {
  assertPlaces(places);
  const prev = centsToUnits(previous);
  return unitsPercent(centsToUnits(current) - prev, absBig(prev), places);
}
/** Sum of any number of amounts (an iterable, so long lists never go through function arguments). */
export function sumCents(values: Iterable<MoneyInput>): BusinessCents {
  let total = 0n;
  for (const value of values) total += centsToUnits(value);
  return unitsToCents(total);
}
const ROUND_STEP_UNITS = { cent: MONEY_SCALE, dollar: MONEY_SCALE * 100n, hundred_dollars: MONEY_SCALE * 10_000n };
/** Display rounding of an amount: whole cents, whole dollars (totals) or hundreds of dollars ("yaklaşık"). */
export function roundCentsTo(cents: MoneyInput, step: "cent" | "dollar" | "hundred_dollars"): BusinessCents {
  const stepUnits = ROUND_STEP_UNITS[step];
  return unitsToCents(roundDiv(centsToUnits(cents), stepUnits) * stepUnits);
}
