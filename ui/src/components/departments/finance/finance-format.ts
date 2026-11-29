/**
 * Fork (finance): numbers, days and times of the Finans screens in the UI language, always through the shared
 * formatters (doc/business-finance.md §3.3). Times are shown in the finance time zone (§3.4).
 */
import { useMemo } from "react";
import {
  addDays,
  businessFinanceLocale,
  formatCount,
  formatDayRange,
  formatDayShort,
  formatMoneyCents,
  formatMonthLabel,
  isBusinessTimeZone,
  localDay,
  type BusinessDay,
  type BusinessFinanceLocale,
  type BusinessMonth,
} from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { dayRuns } from "./finance-model";

type Translate = (key: string, options?: Record<string, unknown>) => string;

const timeFormatters = new Map<string, Intl.DateTimeFormat>();

function safeZone(timeZone: string | null | undefined): string {
  return isBusinessTimeZone(timeZone) ? timeZone : "UTC";
}

function timeFormatter(locale: BusinessFinanceLocale, timeZone: string): Intl.DateTimeFormat {
  const key = `${locale}|${timeZone}`;
  let formatter = timeFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale === "tr" ? "tr-TR" : "en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    timeFormatters.set(key, formatter);
  }
  return formatter;
}

function parseInstant(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

export interface FinanceFormat {
  locale: BusinessFinanceLocale;
  /** Whole dollars by default ("26.110 $"); `2` for cents ("44,10 $"). */
  money: (cents: string | null | undefined, decimals?: 0 | 2) => string;
  count: (value: number) => string;
  day: (day: BusinessDay) => string;
  month: (month: BusinessMonth) => string;
  /** "Haziran–Kasım 2026" (the year once when both months share it), else "Eylül 2026 – Şubat 2027". */
  monthRange: (from: BusinessMonth, to: BusinessMonth) => string;
  /** Runs of days: "26–27 Kas", or "3 Kas, 26–27 Kas". */
  days: (days: readonly BusinessDay[]) => string;
  /** The calendar day of an instant in the finance time zone. */
  dayOf: (iso: string | null | undefined, timeZone: string) => BusinessDay | null;
  /** "bugün 07:02", "dün 07:02" or "25 Kas 05:08" in the finance time zone. */
  when: (iso: string | null | undefined, timeZone: string, now?: Date) => string;
}

export function buildFinanceFormat(locale: BusinessFinanceLocale, t: Translate): FinanceFormat {
  const day = (value: BusinessDay) => formatDayShort(value, locale);
  return {
    locale,
    money: (cents, decimals = 0) => formatMoneyCents(cents ?? null, { locale, decimals }),
    count: (value) => formatCount(value, { locale }),
    day,
    month: (value) => formatMonthLabel(value, locale),
    monthRange: (from, to) => {
      const first = formatMonthLabel(from, locale);
      const last = formatMonthLabel(to, locale);
      if (from === to) return last;
      if (from.slice(0, 4) === to.slice(0, 4)) return `${first.replace(/\s\d{4}$/, "")}–${last}`;
      return `${first} – ${last}`;
    },
    days: (values) => dayRuns(values).map((run) => formatDayRange(run.from, run.to, locale)).join(", "),
    dayOf: (iso, timeZone) => {
      const instant = parseInstant(iso);
      return instant ? localDay(instant, safeZone(timeZone)) : null;
    },
    when: (iso, timeZone, now = new Date()) => {
      const instant = parseInstant(iso);
      if (!instant) return "—";
      const zone = safeZone(timeZone);
      const instantDay = localDay(instant, zone);
      const today = localDay(now, zone);
      const time = timeFormatter(locale, zone).format(instant);
      if (instantDay === today) return t("finance.common.today", { time });
      if (instantDay === addDays(today, -1)) return t("finance.common.yesterday", { time });
      return t("finance.common.dayTime", { day: day(instantDay), time });
    },
  };
}

export function useFinanceFormat(): FinanceFormat {
  const { t, i18n } = useForkTranslation();
  const locale = businessFinanceLocale(i18n.language);
  return useMemo(() => buildFinanceFormat(locale, t), [locale, t]);
}
