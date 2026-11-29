/**
 * Fork (finance): calendar-day helpers the Finans files share (doc §3.4).
 *
 * Internal: `../../business-finance.ts` does not re-export this file, so these helpers are not part of the
 * contract; `isBusinessDay` and `isBusinessMonth` are public through `../time.ts`.
 */
import type { BusinessDay, BusinessMonth } from "../constants.js";

const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
export const MONTH_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function pad2(value: number | bigint): string {
  return String(value).padStart(2, "0");
}
export function lastDayNumber(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
export function isBusinessMonth(value: unknown): value is BusinessMonth {
  return typeof value === "string" && MONTH_PATTERN.test(value);
}
export function isBusinessDay(value: unknown): value is BusinessDay {
  if (typeof value !== "string") return false;
  const match = DAY_PATTERN.exec(value);
  if (!match) return false;
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= lastDayNumber(Number(match[1]), month);
}
export function dayToMs(day: BusinessDay): number {
  const match = DAY_PATTERN.exec(day);
  if (!match || !isBusinessDay(day)) throw new Error(`Invalid day "${day}" (use YYYY-MM-DD)`);
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function assertMonth(month: BusinessMonth): void {
  if (!isBusinessMonth(month)) throw new Error(`Invalid month "${month}" (use YYYY-MM)`);
}
