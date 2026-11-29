/**
 * Fork (finance): store tax and commission of the Adapty pull (doc/business-finance.md §8.8.2; Phase 0: derived per
 * country, Adapty has no such field). Pure arithmetic on money units (10⁻⁷ cent). Split out of `adapty.ts`, which
 * re-exports the public names.
 */
import { MONEY_SCALE, roundDiv, type BusinessAcquisition, type BusinessSubscriptionKind } from "@paperclipai/shared";
import { shapeError } from "./adapty-http.js";

/** One cent in money units (10⁻⁷ cent each): the rounding slack between two Adapty answers of the same figure. */
export const CENT = MONEY_SCALE;
/** A cell value is the difference of two answers (all − ads, revenue + refunds): two roundings at most. */
export const CELL_TOLERANCE = 2n * CENT;

/** Money units of one segment and day: customer price with tax, after commission, after commission and tax. */
export interface AdaptyMoney {
  gross: bigint;
  proceeds: bigint;
  net: bigint;
}

// ---------------------------------------------------------------------------
// Store tax and commission (Phase 0: derived per country; no Adapty field)
// ---------------------------------------------------------------------------

/**
 * The tax share (proceeds − net) ÷ proceeds as a fraction clamped to [0, 1], or null when proceeds are 0. With one tax
 * rate per country it always lies in [0, 1]; only a day mixing payments of two tax rates (a rate change) with proceeds
 * near zero can leave it, and the clamp keeps that day's tax within revenue. Swapped fields are caught over the whole
 * window instead (`assertMoneyOrder`).
 */
function taxShare(money: AdaptyMoney): { numerator: bigint; denominator: bigint } | null {
  if (money.proceeds === 0n) return null;
  let numerator = money.proceeds - money.net;
  let denominator = money.proceeds;
  if (denominator < 0n) {
    numerator = -numerator;
    denominator = -denominator;
  }
  if (numerator < 0n) numerator = 0n;
  if (numerator > denominator) numerator = denominator;
  return { numerator, denominator };
}

/**
 * Store tax of one country (or bucket) on one day: revenue × (1 − net_revenue ÷ proceeds), rounded once to whole
 * cents (`roundDiv`). Exact because Adapty applies one tax rate per country, whatever the commission rate, so the
 * formula also holds on a negative (refund-heavy) day, where the tax comes back negative. Proceeds of 0 leave no
 * ratio: tax 0 and the whole difference is commission.
 */
export function adaptyStoreTaxUnits(money: AdaptyMoney): bigint {
  const share = taxShare(money);
  if (share === null) return 0n;
  return roundDiv(money.gross * share.numerator, share.denominator * CENT) * CENT;
}

/** Tax and commission of one country: commission = revenue − tax − net_revenue, so tax + commission + net = revenue. */
export function deriveAdaptyCountryDeductions(money: AdaptyMoney): { tax: bigint; commission: bigint } {
  const tax = adaptyStoreTaxUnits(money);
  return { tax, commission: money.gross - tax - money.net };
}

/** One ledger cell of a day: a subscription kind (null when the period label is unknown) × an acquisition. */
export interface AdaptyLedgerCell extends AdaptyMoney {
  kind: BusinessSubscriptionKind | null;
  acquisition: BusinessAcquisition;
  /** `refund_money` customer price of the cell (positive). */
  refunds: bigint;
}
/** The cell's four ledger lines as non-negative magnitudes: customers paid − tax − refunds − commission = net. */
export interface AdaptyCellLines {
  kind: BusinessSubscriptionKind | null;
  acquisition: BusinessAcquisition;
  customersPaid: bigint;
  storeTax: bigint;
  refunds: bigint;
  storeCommission: bigint;
}

/**
 * Spreads `total` over cells in proportion to `weights` (each at most its cap), in whole cents where it can:
 * proportional floors, then the leftover cents by the largest remainder, then any sub-cent tail to the cell with
 * the most room. `0 ≤ total ≤ Σ caps` is the caller's promise.
 */
function allocate(total: bigint, weights: readonly bigint[], caps: readonly bigint[]): bigint[] {
  const out = caps.map(() => 0n);
  const room = (index: number) => caps[index]! - out[index]!;
  let remaining = total;
  for (let round = 0; round <= caps.length && remaining > 0n; round += 1) {
    const open = caps.map((_, index) => index).filter((index) => room(index) > 0n);
    if (open.length === 0) break;
    const positive = (index: number) => (weights[index]! > 0n ? weights[index]! : 0n);
    const byWeight = open.reduce((sum, index) => sum + positive(index), 0n) > 0n;
    const weightOf = (index: number) => (byWeight ? positive(index) : room(index));
    const weightSum = open.reduce((sum, index) => sum + weightOf(index), 0n);
    let given = 0n;
    const remainders: Array<{ index: number; remainder: bigint }> = [];
    for (const index of open) {
      const exact = remaining * weightOf(index);
      let take = (exact / weightSum / CENT) * CENT;
      if (take > room(index)) take = room(index);
      out[index] = out[index]! + take;
      given += take;
      remainders.push({ index, remainder: exact - take * weightSum });
    }
    remaining -= given;
    remainders.sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1));
    for (const { index } of remainders) {
      if (remaining < CENT) break;
      if (weightOf(index) === 0n || room(index) < CENT) continue;
      out[index] = out[index]! + CENT;
      remaining -= CENT;
      given += CENT;
    }
    if (given === 0n) break;
  }
  while (remaining > 0n) {
    let best = -1;
    for (let index = 0; index < caps.length; index += 1) if (room(index) > 0n && (best < 0 || room(index) > room(best))) best = index;
    if (best < 0) break;
    const take = remaining < room(best) ? remaining : room(best);
    out[best] = out[best]! + take;
    remaining -= take;
  }
  return out;
}

/**
 * One day's ledger lines per cell (§8.8.2). Customers paid = revenue + refunds and the cell's net revenue are exact
 * per cell; the day's store tax (`dayTax`, the sum of the per-country derivation) is spread over the cells by each
 * cell's own estimate, so the day's four lines add up to Adapty's figures exactly:
 * - customers paid = revenue + `refund_money`, tax = Σ countries, refunds = `refund_money` (never subtracted again),
 *   commission = revenue − tax − net revenue;
 * - every line keeps its sign (the ledger stores deductions as negative amounts): a refund-heavy cell (revenue below
 *   its net revenue) carries no tax or commission, its refunds line is lowered by the tax and commission the store
 *   returned, and that much of the day's refunds moves to cells with commission room, keeping the day's refunds equal
 *   to Adapty's refund total;
 * - a day whose countries give a negative tax total, or more tax than the cells can hold, is clamped (identities
 *   per cell still hold).
 */
export function splitAdaptyDay(cells: readonly AdaptyLedgerCell[], dayTax: bigint, tolerance: bigint = CELL_TOLERANCE): AdaptyCellLines[] {
  const prepared = cells.map((cell) => {
    let refunds = cell.refunds;
    let customersPaid = cell.gross + refunds;
    if (customersPaid < 0n) {
      // Refunds smaller than a negative revenue: only rounding between two answers may do that.
      if (customersPaid < -tolerance) throw shapeError();
      refunds -= customersPaid;
      customersPaid = 0n;
    }
    let deductions = customersPaid - cell.net;
    if (deductions < 0n) {
      if (deductions < -tolerance) throw shapeError();
      customersPaid = cell.net;
      deductions = 0n;
    }
    return { cell, customersPaid, refunds, deductions, room: deductions - refunds };
  });
  const caps = prepared.map((entry) => (entry.room > 0n ? entry.room : 0n));
  const weights = prepared.map((entry, index) => {
    if (caps[index]! === 0n) return 0n;
    const share = taxShare(entry.cell);
    if (share === null) return 0n;
    const estimate = roundDiv(entry.cell.gross * share.numerator, share.denominator);
    return estimate < 0n ? 0n : estimate > caps[index]! ? caps[index]! : estimate;
  });
  const capSum = caps.reduce((sum, cap) => sum + cap, 0n);
  const taxTarget = dayTax < 0n ? 0n : dayTax > capSum ? capSum : dayTax;
  const taxes = allocate(taxTarget, weights, caps);
  const returned = prepared.reduce((sum, entry) => sum + (entry.room < 0n ? -entry.room : 0n), 0n);
  const headroom = caps.map((cap, index) => cap - taxes[index]!);
  const headroomSum = headroom.reduce((sum, value) => sum + value, 0n);
  const moved = allocate(returned < headroomSum ? returned : headroomSum, headroom, headroom);
  return prepared.map((entry, index) => {
    if (entry.room < 0n) {
      return { kind: entry.cell.kind, acquisition: entry.cell.acquisition, customersPaid: entry.customersPaid, storeTax: 0n, refunds: entry.deductions, storeCommission: 0n };
    }
    return {
      kind: entry.cell.kind,
      acquisition: entry.cell.acquisition,
      customersPaid: entry.customersPaid,
      storeTax: taxes[index]!,
      refunds: entry.refunds + moved[index]!,
      storeCommission: caps[index]! - taxes[index]! - moved[index]!,
    };
  });
}
