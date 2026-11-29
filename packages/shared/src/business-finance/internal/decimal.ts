/**
 * Fork (finance): bigint decimal helpers the Finans files share (doc §3.2).
 *
 * Internal: `../../business-finance.ts` does not re-export this file, so these helpers are not part of the
 * contract; `roundDiv` is public through `../money.ts`.
 */

const MAX_DECIMAL_TEXT = 120;

export function pow10(places: number): bigint {
  return 10n ** BigInt(places);
}
export function absBig(value: bigint): bigint {
  return value < 0n ? -value : value;
}
export function assertPlaces(places: number): void {
  if (!Number.isInteger(places) || places < 0 || places > 12) throw new Error("places must be a whole number from 0 to 12");
}
/** A signed integer scaled by 10^places as a decimal string with exactly `places` decimals. */
export function scaledToDecimal(value: bigint, places: number): string {
  const sign = value < 0n ? "-" : "";
  const magnitude = absBig(value);
  if (places === 0) return `${sign}${magnitude}`;
  const divisor = pow10(places);
  return `${sign}${magnitude / divisor}.${String(magnitude % divisor).padStart(places, "0")}`;
}

/** Integer division rounded half away from zero (the rounding money.ts uses). */
export function roundDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) throw new Error("Division by zero");
  const negative = (numerator < 0n) !== (denominator < 0n);
  const n = absBig(numerator);
  const d = absBig(denominator);
  const quotient = (2n * n + d) / (2n * d);
  return negative ? -quotient : quotient;
}
/** Ceiling of a non-negative numerator over a positive denominator. */
export function ceilDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator - 1n) / denominator;
}

const DECIMAL_TEXT = /^([+-]?)(\d+)(?:\.(\d+))?$/;
export function parseDecimal(text: string): { digits: bigint; scale: number } {
  const trimmed = String(text).trim();
  const match = trimmed.length <= MAX_DECIMAL_TEXT ? DECIMAL_TEXT.exec(trimmed) : null;
  if (!match) throw new Error("Invalid decimal number");
  const fraction = match[3] ?? "";
  const digits = BigInt(`${match[2]}${fraction}`);
  return { digits: match[1] === "-" ? -digits : digits, scale: fraction.length };
}

export const MAJOR_AMOUNT = /^\d{1,12}(?:\.\d{1,6})?$/;

export const RATE_TEXT = /^\d{1,12}(?:\.\d{1,12})?$/;

export function unitsRatio(numerator: bigint, denominator: bigint, places: number): string | null {
  if (denominator === 0n) return null;
  return scaledToDecimal(roundDiv(numerator * pow10(places), denominator), places);
}
export function unitsPercent(part: bigint, whole: bigint, places: number): string | null {
  if (whole === 0n) return null;
  return scaledToDecimal(roundDiv(part * 100n * pow10(places), whole), places);
}
