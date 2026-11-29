/**
 * Fork (finance): row helpers the §4 calculation files share.
 *
 * Internal: `../../business-finance.ts` does not re-export this file, so these helpers are not part of the
 * contract.
 */
import { businessCategoryMeta, type BusinessDay, type BusinessLedgerCategory } from "../constants.js";
import type { BusinessIncomeBasis } from "../settings.js";
import type { BusinessMonthDays } from "../time.js";

export function inView(day: BusinessDay, view: BusinessMonthDays): boolean {
  return view.throughDay !== null && day >= view.firstDay && day <= view.throughDay;
}
export function addTo<K>(map: Map<K, bigint>, key: K, amount: bigint): void {
  map.set(key, (map.get(key) ?? 0n) + amount);
}
export function maxDay(a: BusinessDay, b: BusinessDay): BusinessDay {
  return a > b ? a : b;
}
export function minDay(a: BusinessDay, b: BusinessDay): BusinessDay {
  return a < b ? a : b;
}

/** Rows of the basis that make up subscription income (net: the four categories; gross: customers paid). */
export function isBasisSubscriptionCategory(category: BusinessLedgerCategory, basis: BusinessIncomeBasis): boolean {
  return basis === "gross" ? category === "customers_paid" : businessCategoryMeta(category).subscription === true;
}

/** Counts are whole numbers by contract (§8.8.4); a stray fraction is rounded instead of throwing. */
export function countUnits(value: number): bigint {
  return BigInt(Math.round(value));
}
