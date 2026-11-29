/**
 * Fork (finance): subscriber movement (doc §4.2), per product and in total. Public through
 * `../business-finance.ts`.
 */
import type { BusinessAcquisition, BusinessDay, BusinessMonth, BusinessPercent } from "./constants.js";
import { countUnits, inView } from "./internal/calc.js";
import { unitsPercent } from "./internal/decimal.js";
import { addDays, businessMonthDays } from "./time.js";

// §4.2 Subscriber movement ---------------------------------------------------

export interface BusinessSubscriberSnapshot {
  /** `active_paid_subscribers` at the end of this day. */
  day: BusinessDay;
  projectId: string | null;
  value: number;
}
export interface BusinessSubscriberGain {
  /** `new_paid_subscribers` of this day. */
  day: BusinessDay;
  projectId: string | null;
  acquisition: BusinessAcquisition | null;
  value: number;
}
export interface BusinessSubscriberLoss {
  /** `expired_subscribers` of this day: Adapty's own chart of paid subscriptions that lost access. */
  day: BusinessDay;
  projectId: string | null;
  value: number;
}
export interface BusinessSubscriberCounts {
  start: number;
  end: number;
  gained: number;
  gainedByAcquisition: { ad: number; organic: number; unknown: number };
  /** Σ `expired_subscribers` over the view (Adapty's churn chart; a residual would hide returning subscribers). */
  lost: number;
  lostPercent: BusinessPercent | null;
  /**
   * "Geri dönen ve diğer" = end − (start + gained − lost), so "ay başı + gelen − ayrılan + geri dönen ve diğer =
   * bugün" holds exactly: subscriptions that came back (billing recovery, reactivation; Adapty does not count them as
   * new), refunded subscriptions Adapty takes out of past days, and late churn. May be negative.
   */
  returningAndOther: number;
  net: number;
  netPercent: BusinessPercent | null;
}
export interface BusinessSubscriberMovement extends BusinessSubscriberCounts {
  perProduct: Array<BusinessSubscriberCounts & { projectId: string | null; name: string | null }>;
}
/** How far back a missing snapshot may be replaced by an earlier day's value. */
export const BUSINESS_SNAPSHOT_FALLBACK_DAYS = 3;

function subscriberCounts(start: number, end: number, gained: { ad: number; organic: number; unknown: number }, lost: number): BusinessSubscriberCounts {
  const total = gained.ad + gained.organic + gained.unknown;
  const net = end - start;
  return {
    start,
    end,
    gained: total,
    gainedByAcquisition: gained,
    lost,
    lostPercent: unitsPercent(countUnits(lost), countUnits(start), 0),
    returningAndOther: end - (start + total - lost),
    net,
    netPercent: unitsPercent(countUnits(net), countUnits(start), 0),
  };
}
/**
 * §4.2, per product and in total. Start = the snapshot of the day before the month, end = of the view's last
 * day (nearest earlier day within 3 days). Lost = Σ `expired_subscribers` of the view; the reconciliation line
 * `returningAndOther` closes the movement. Null ("veri yok") when any product lacks one of the two snapshots.
 */
export function computeSubscriberMovement(input: {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  snapshots: readonly BusinessSubscriberSnapshot[];
  gained: readonly BusinessSubscriberGain[];
  expired: readonly BusinessSubscriberLoss[];
  projects?: ReadonlyArray<{ id: string; name: string }>;
}): BusinessSubscriberMovement | null {
  const view = businessMonthDays(input.month, input.asOfDay);
  if (view.throughDay === null) return null;
  const startDay = addDays(view.firstDay, -1);
  const endDay = view.throughDay;
  const keyOf = (projectId: string | null) => projectId ?? "";
  const byProduct = new Map<string, Map<BusinessDay, number>>();
  const products: string[] = [];
  const touch = (key: string) => {
    if (!byProduct.has(key)) {
      byProduct.set(key, new Map());
      products.push(key);
    }
    return byProduct.get(key) as Map<BusinessDay, number>;
  };
  for (const snapshot of input.snapshots) {
    const days = touch(keyOf(snapshot.projectId));
    days.set(snapshot.day, (days.get(snapshot.day) ?? 0) + snapshot.value);
  }
  const gains = new Map<string, { ad: number; organic: number; unknown: number }>();
  for (const gain of input.gained) {
    if (!inView(gain.day, view)) continue;
    const key = keyOf(gain.projectId);
    touch(key);
    const bucket = gains.get(key) ?? { ad: 0, organic: 0, unknown: 0 };
    if (gain.acquisition === "ad") bucket.ad += gain.value;
    else if (gain.acquisition === "organic") bucket.organic += gain.value;
    else bucket.unknown += gain.value;
    gains.set(key, bucket);
  }
  const losses = new Map<string, number>();
  for (const loss of input.expired) {
    if (!inView(loss.day, view)) continue;
    const key = keyOf(loss.projectId);
    touch(key);
    losses.set(key, (losses.get(key) ?? 0) + loss.value);
  }
  if (products.length === 0) return null;
  const snapshotOn = (days: Map<BusinessDay, number>, day: BusinessDay): number | null => {
    for (let back = 0; back <= BUSINESS_SNAPSHOT_FALLBACK_DAYS; back += 1) {
      const value = days.get(addDays(day, -back));
      if (value !== undefined) return value;
    }
    return null;
  };
  const names = new Map((input.projects ?? []).map((project) => [project.id, project.name] as const));
  const order = [...(input.projects ?? []).map((project) => project.id).filter((id) => byProduct.has(id)), ...products.filter((key) => !names.has(key))];
  const perProduct: BusinessSubscriberMovement["perProduct"] = [];
  for (const key of order) {
    const days = byProduct.get(key) as Map<BusinessDay, number>;
    const start = snapshotOn(days, startDay);
    const end = snapshotOn(days, endDay);
    if (start === null || end === null) return null;
    const projectId = key === "" ? null : key;
    perProduct.push({
      projectId,
      name: projectId === null ? null : names.get(projectId) ?? null,
      ...subscriberCounts(start, end, gains.get(key) ?? { ad: 0, organic: 0, unknown: 0 }, losses.get(key) ?? 0),
    });
  }
  const sumOf = (pick: (row: BusinessSubscriberCounts) => number) => perProduct.reduce((total, row) => total + pick(row), 0);
  return {
    ...subscriberCounts(sumOf((row) => row.start), sumOf((row) => row.end), {
      ad: sumOf((row) => row.gainedByAcquisition.ad),
      organic: sumOf((row) => row.gainedByAcquisition.organic),
      unknown: sumOf((row) => row.gainedByAcquisition.unknown),
    }, sumOf((row) => row.lost)),
    perProduct,
  };
}
