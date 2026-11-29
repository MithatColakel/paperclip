/**
 * Fork (finance): the extra formats of Genel bakış, the phone summary and Tüm şirketler, on top of
 * `useFinanceFormat`, always through the shared formatters (doc/business-finance.md §3.3).
 */
import { useMemo } from "react";
import {
  formatCount,
  formatDayRange,
  formatMoneyCents,
  formatMonthLabel,
  formatMonthShort,
  formatPercent,
  formatRatio,
  formatThousands,
  scaleCents,
  type BusinessDay,
  type BusinessMonth,
} from "@paperclipai/shared";
import { useFinanceFormat, type FinanceFormat } from "./finance-format";

export interface OverviewFormat extends FinanceFormat {
  /** "Ekim" / "October": the month's name without its year (sentences add "ayının", "ayına"). */
  monthName: (month: BusinessMonth) => string;
  /** "Eki" / "Oct" (chart labels). */
  monthShort: (month: BusinessMonth) => string;
  /** Thousands of dollars with one decimal: "26,1" / "26.1" (charts; "Rakamlar bin dolar."). */
  thousands: (cents: string | null | undefined) => string;
  /** "1,29 $" / "$1.29"; "—" for null. */
  ratio: (value: string | null | undefined) => string;
  /** "%43" / "43%"; `signed` adds a plus sign ("+%11"). */
  percent: (value: string | null | undefined, signed?: boolean) => string;
  /** "+1.040" / "−820": counts with their sign. */
  signedCount: (value: number) => string;
  /** Money with its sign: "+1.500 $" / "−2.400 $". */
  signedMoney: (cents: string | null | undefined) => string;
  /** Whole dollars without the dollar sign ("4.180"), for the short notes under a line. */
  dollars: (cents: string) => string;
  /** "1–27 Kas" / "Nov 1–27". */
  dayRange: (from: BusinessDay, to: BusinessDay) => string;
}

export function useOverviewFormat(): OverviewFormat {
  const base = useFinanceFormat();
  return useMemo(() => {
    const locale = base.locale;
    return {
      ...base,
      monthName: (month) => formatMonthLabel(month, locale).replace(/\s\d{4}$/, ""),
      monthShort: (month) => formatMonthShort(month, locale),
      thousands: (cents) => formatThousands(cents ?? null, { locale }),
      ratio: (value) => formatRatio(value ?? null, { locale }),
      percent: (value, signed = false) => formatPercent(value ?? null, { locale, sign: signed ? "always" : "auto" }),
      signedCount: (value) => formatCount(value, { locale, sign: "always" }),
      signedMoney: (cents) => formatMoneyCents(cents ?? null, { locale, decimals: 0, sign: "always" }),
      dollars: (cents) => formatCount(scaleCents(cents, 1n, 100n), { locale }),
      dayRange: (from, to) => formatDayRange(from, to, locale),
    };
  }, [base]);
}
