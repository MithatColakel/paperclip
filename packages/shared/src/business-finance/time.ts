/**
 * Fork (finance): days, months and the finance time zone (doc §3.4), and the month views the §4 rules read. Public
 * through `../business-finance.ts`.
 */
import type { BusinessDay, BusinessMonth, BusinessPercent } from "./constants.js";
import { assertMonth, dayToMs, lastDayNumber, pad2 } from "./internal/days.js";
import { unitsPercent } from "./internal/decimal.js";
// Public here; defined with the other calendar-day helpers in internal/days.ts.
export { isBusinessDay, isBusinessMonth } from "./internal/days.js";

// ---------------------------------------------------------------------------
// §3.4 Days, months and the finance time zone
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

function msToDay(ms: number): BusinessDay {
  const date = new Date(ms);
  return `${String(date.getUTCFullYear()).padStart(4, "0")}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
}

/** `day + n` calendar days (UTC-free date arithmetic). */
export function addDays(day: BusinessDay, n: number): BusinessDay {
  if (!Number.isInteger(n)) throw new Error("addDays needs a whole number of days");
  return msToDay(dayToMs(day) + n * DAY_MS);
}
/** `a − b` in calendar days. */
export function dayDiff(a: BusinessDay, b: BusinessDay): number {
  return Math.round((dayToMs(a) - dayToMs(b)) / DAY_MS);
}
export function businessDaysInMonth(month: BusinessMonth): number {
  assertMonth(month);
  return lastDayNumber(Number(month.slice(0, 4)), Number(month.slice(5, 7)));
}
export function businessMonthOfDay(day: BusinessDay): BusinessMonth {
  dayToMs(day);
  return day.slice(0, 7);
}
export function businessMonthFirstDay(month: BusinessMonth): BusinessDay {
  assertMonth(month);
  return `${month}-01`;
}
export function businessMonthLastDay(month: BusinessMonth): BusinessDay {
  return `${month}-${pad2(businessDaysInMonth(month))}`;
}
export function businessAddMonths(month: BusinessMonth, n: number): BusinessMonth {
  assertMonth(month);
  if (!Number.isInteger(n)) throw new Error("businessAddMonths needs a whole number of months");
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + n;
  return `${String(Math.floor(index / 12)).padStart(4, "0")}-${pad2((index % 12) + 1)}`;
}

/** Valid IANA zone for `Intl` (422 `invalid_time_zone` otherwise, §3.4). */
export function isBusinessTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.trim() === "" || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
const zoneDayFormatters = new Map<string, Intl.DateTimeFormat>();
function zoneDayFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = zoneDayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    zoneDayFormatters.set(timeZone, formatter);
  }
  return formatter;
}
/** Calendar day of an instant in a time zone. */
export function localDay(instant: Date | number, timeZone: string): BusinessDay {
  const date = typeof instant === "number" ? new Date(instant) : instant;
  let year = "";
  let month = "";
  let day = "";
  for (const part of zoneDayFormatter(timeZone).formatToParts(date)) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
  }
  return `${year.padStart(4, "0")}-${month}-${day}`;
}
/** Yesterday in the finance time zone: the last complete day a view covers (§3.4). */
export function asOfDay(now: Date | number, timeZone: string): BusinessDay {
  return addDays(localDay(now, timeZone), -1);
}
/** The first instant of a local day (local 00:00, or the first minute after a DST gap at midnight). */
export function businessDayStartUtc(day: BusinessDay, timeZone: string): Date {
  const base = dayToMs(day);
  // Offsets lie within −12 h … +14 h, so the local day starts inside (base − 16 h, base + 16 h].
  let low = base - 16 * HOUR_MS;
  let high = base + 16 * HOUR_MS;
  while (high - low > MINUTE_MS) {
    const middle = low + Math.floor((high - low) / (2 * MINUTE_MS)) * MINUTE_MS;
    if (localDay(middle, timeZone) >= day) high = middle;
    else low = middle;
  }
  return new Date(high);
}
export interface BusinessMonthWindow {
  firstDay: BusinessDay;
  lastDay: BusinessDay;
  daysInMonth: number;
  /** Local 00:00 on day 1. */
  startUtc: Date;
  /** Local 00:00 on day 1 of the next month. */
  endUtc: Date;
}
/** The month's instants in the finance time zone, DST-safe (§3.4). */
export function monthWindow(month: BusinessMonth, timeZone: string): BusinessMonthWindow {
  const firstDay = businessMonthFirstDay(month);
  const lastDay = businessMonthLastDay(month);
  return {
    firstDay,
    lastDay,
    daysInMonth: businessDaysInMonth(month),
    startUtc: businessDayStartUtc(firstDay, timeZone),
    endUtc: businessDayStartUtc(addDays(lastDay, 1), timeZone),
  };
}
export interface BusinessMonthReadWindow extends BusinessMonthWindow {
  /** min(lastDay, asOfDay); null for a month without a complete day. */
  throughDay: BusinessDay | null;
  daysCovered: number;
  /** The month is not complete yet (the current month). */
  partial: boolean;
}
/** The reading window of a month view: the current month ends at local 00:00 of `asOfDay + 1` (§3.4). */
export function businessMonthReadWindow(month: BusinessMonth, asOf: BusinessDay, timeZone: string): BusinessMonthReadWindow {
  const window = monthWindow(month, timeZone);
  const view = businessMonthDays(month, asOf);
  const throughDay = view.throughDay;
  const endUtc = throughDay === null ? window.startUtc
    : throughDay === window.lastDay ? window.endUtc
      : businessDayStartUtc(addDays(throughDay, 1), timeZone);
  return {
    ...window,
    endUtc,
    throughDay,
    daysCovered: throughDay === null ? 0 : dayDiff(throughDay, window.firstDay) + 1,
    partial: throughDay !== null && throughDay < window.lastDay,
  };
}

// ---------------------------------------------------------------------------
// Month views of the §4 rules ("in month M" means days firstDay … min(lastDay, asOfDay))
// ---------------------------------------------------------------------------

export interface BusinessMonthDays {
  month: BusinessMonth;
  firstDay: BusinessDay;
  lastDay: BusinessDay;
  daysInMonth: number;
  /** min(lastDay, asOfDay); null while the month has no complete day (a future month). */
  throughDay: BusinessDay | null;
}
export function businessMonthDays(month: BusinessMonth, asOf: BusinessDay): BusinessMonthDays {
  dayToMs(asOf);
  const firstDay = businessMonthFirstDay(month);
  const lastDay = businessMonthLastDay(month);
  const throughDay = asOf < firstDay ? null : asOf < lastDay ? asOf : lastDay;
  return { month, firstDay, lastDay, daysInMonth: businessDaysInMonth(month), throughDay };
}
/** True for the month that contains today (= asOfDay + 1). */
export function isCurrentBusinessMonth(month: BusinessMonth, asOf: BusinessDay): boolean {
  return businessMonthOfDay(addDays(asOf, 1)) === month;
}
/** "ayın %90'ı geçti": covered days and their share of the month; the bar marker sits at the same place (§4.3 item 10). */
export function businessMonthProgress(month: BusinessMonth, asOf: BusinessDay): { daysInMonth: number; daysElapsed: number; monthElapsedPercent: BusinessPercent } {
  const view = businessMonthDays(month, asOf);
  const daysElapsed = view.throughDay === null ? 0 : dayDiff(view.throughDay, view.firstDay) + 1;
  return { daysInMonth: view.daysInMonth, daysElapsed, monthElapsedPercent: unitsPercent(BigInt(daysElapsed), BigInt(view.daysInMonth), 0) ?? "0" };
}
