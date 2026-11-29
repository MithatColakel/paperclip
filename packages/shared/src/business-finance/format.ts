/**
 * Fork (finance): Turkish and English formatting of amounts, ratios, percents, counts, days and months (doc §3.3),
 * plus the slugs and recurring keys of areas, sources and invoices and the H2 number rule of agents' text
 * (`businessTextHasNumbers`). Public through `../business-finance.ts`.
 */
import { MONEY_SCALE, centsToUnits, type MoneyInput } from "../money.js";
import type { BusinessDay, BusinessLedgerCategory, BusinessMonth } from "./constants.js";
import { assertMonth, dayToMs, pad2 } from "./internal/days.js";
import { absBig, parseDecimal, pow10 } from "./internal/decimal.js";
import { roundDiv } from "./money.js";
import { businessMonthDays } from "./time.js";

// ---------------------------------------------------------------------------
// §3.3 Formatting (Turkish and English)
// ---------------------------------------------------------------------------

export const BUSINESS_FINANCE_LOCALES = ["tr", "en"] as const;
export type BusinessFinanceLocale = (typeof BUSINESS_FINANCE_LOCALES)[number];
/** "tr", "tr-TR" → tr; everything else → en. */
export function businessFinanceLocale(language: string | null | undefined): BusinessFinanceLocale {
  return typeof language === "string" && language.trim().toLowerCase().startsWith("tr") ? "tr" : "en";
}
export interface BusinessFormatOptions {
  locale: BusinessFinanceLocale;
  /** "always" prints a plus sign on positive values; the minus sign is always U+2212. */
  sign?: "auto" | "always";
}
export interface BusinessMoneyFormatOptions extends BusinessFormatOptions {
  /** 0 = whole dollars (totals, the default); 2 = cents (ledger rows, unit costs). */
  decimals?: 0 | 2;
}

const MINUS_SIGN = "−";
const NO_BREAK_SPACE = " ";
const EN_DASH = "–";
/** Shown for a missing value (null ratio, money or percent). */
export const BUSINESS_EMPTY_VALUE = "—";

const integerFormatters = new Map<BusinessFinanceLocale, Intl.NumberFormat>();
function groupInteger(value: bigint, locale: BusinessFinanceLocale): string {
  let formatter = integerFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale === "tr" ? "tr-TR" : "en-US", { maximumFractionDigits: 0 });
    integerFormatters.set(locale, formatter);
  }
  return formatter.format(value);
}
function decimalSeparator(locale: BusinessFinanceLocale): string {
  return locale === "tr" ? "," : ".";
}
function signPrefix(negative: boolean, zero: boolean, sign: "auto" | "always" | undefined): string {
  if (zero) return "";
  if (negative) return MINUS_SIGN;
  return sign === "always" ? "+" : "";
}
function withDollar(prefix: string, body: string, locale: BusinessFinanceLocale): string {
  return locale === "tr" ? `${prefix}${body}${NO_BREAK_SPACE}$` : `${prefix}$${body}`;
}

/** tr "26.110 $", "44,10 $", "−2.400 $", "+1.500 $"; en "$26,110", "$44.10", "−$2,400", "+$1,500". */
export function formatMoneyCents(cents: MoneyInput | null | undefined, options: BusinessMoneyFormatOptions): string {
  if (cents === null || cents === undefined) return BUSINESS_EMPTY_VALUE;
  const decimals = options.decimals ?? 0;
  const rounded = roundDiv(centsToUnits(cents), decimals === 2 ? MONEY_SCALE : MONEY_SCALE * 100n);
  const magnitude = absBig(rounded);
  const body = decimals === 2
    ? `${groupInteger(magnitude / 100n, options.locale)}${decimalSeparator(options.locale)}${pad2(magnitude % 100n)}`
    : groupInteger(magnitude, options.locale);
  return withDollar(signPrefix(rounded < 0n, magnitude === 0n, options.sign), body, options.locale);
}
/** A 4-decimal ratio with two decimals: tr "1,29 $", en "$1.29"; "—" for null. */
export function formatRatio(value: string | null | undefined, options: { locale: BusinessFinanceLocale }): string {
  if (value === null || value === undefined) return BUSINESS_EMPTY_VALUE;
  const hundredths = roundDiv(centsToUnits(value), 100_000n);
  const magnitude = absBig(hundredths);
  const body = `${groupInteger(magnitude / 100n, options.locale)}${decimalSeparator(options.locale)}${pad2(magnitude % 100n)}`;
  return withDollar(hundredths < 0n ? MINUS_SIGN : "", body, options.locale);
}
/**
 * tr "%43", "%1,2", "+%11"; en "43%", "1.2%", "+11%". Whole numbers, except a value below 10 that needs one
 * decimal ("1.2" → "%1,2"; "7.04" → "%7"); rounding is done once from the given string.
 */
export function formatPercent(value: MoneyInput | null | undefined, options: BusinessFormatOptions): string {
  if (value === null || value === undefined) return BUSINESS_EMPTY_VALUE;
  const units = centsToUnits(value);
  const tenths = roundDiv(units, MONEY_SCALE / 10n);
  let body: string;
  let negative: boolean;
  let zero: boolean;
  if (absBig(tenths) >= 100n || tenths % 10n === 0n) {
    const whole = roundDiv(units, MONEY_SCALE);
    body = groupInteger(absBig(whole), options.locale);
    negative = whole < 0n;
    zero = whole === 0n;
  } else {
    const magnitude = absBig(tenths);
    body = `${magnitude / 10n}${decimalSeparator(options.locale)}${magnitude % 10n}`;
    negative = tenths < 0n;
    zero = false;
  }
  const prefix = signPrefix(negative, zero, options.sign);
  return options.locale === "tr" ? `${prefix}%${body}` : `${prefix}${body}%`;
}
/** tr "1.842", "+1.040", "−820"; en "1,842". */
export function formatCount(value: number | bigint | string | null | undefined, options: BusinessFormatOptions): string {
  if (value === null || value === undefined) return BUSINESS_EMPTY_VALUE;
  const whole = typeof value === "bigint" ? value : roundDiv(centsToUnits(value), MONEY_SCALE);
  const magnitude = absBig(whole);
  return `${signPrefix(whole < 0n, magnitude === 0n, options.sign)}${groupInteger(magnitude, options.locale)}`;
}
/** Thousands of dollars with one decimal for charts: tr "26,1", en "26.1" ("Rakamlar bin dolar."). */
export function formatThousands(cents: MoneyInput | null | undefined, options: { locale: BusinessFinanceLocale }): string {
  if (cents === null || cents === undefined) return BUSINESS_EMPTY_VALUE;
  const tenths = roundDiv(centsToUnits(cents), MONEY_SCALE * 10_000n);
  const magnitude = absBig(tenths);
  return `${tenths < 0n ? MINUS_SIGN : ""}${groupInteger(magnitude / 10n, options.locale)}${decimalSeparator(options.locale)}${magnitude % 10n}`;
}
/**
 * A ledger row's original amount in its own currency (§3.1), two decimals: tr "412,00 EUR", "−1.234,50 TRY"; en
 * "EUR 412.00". Its cents are hundredths of that currency's major unit, whatever the currency's minor-unit count; a USD
 * amount goes through `formatMoneyCents` ("412,00 $").
 */
export function formatCurrencyCents(cents: MoneyInput | null | undefined, currency: string, options: BusinessFormatOptions): string {
  if (cents === null || cents === undefined) return BUSINESS_EMPTY_VALUE;
  if (currency === "USD") return formatMoneyCents(cents, { ...options, decimals: 2 });
  const rounded = roundDiv(centsToUnits(cents), MONEY_SCALE);
  const magnitude = absBig(rounded);
  const body = `${groupInteger(magnitude / 100n, options.locale)}${decimalSeparator(options.locale)}${pad2(magnitude % 100n)}`;
  const prefix = signPrefix(rounded < 0n, magnitude === 0n, options.sign);
  return options.locale === "tr" ? `${prefix}${body}${NO_BREAK_SPACE}${currency}` : `${prefix}${currency}${NO_BREAK_SPACE}${body}`;
}
/**
 * An exchange rate (USD per unit, at most 12 decimals, §3.5) for display, rounded once: `maxDecimals` (default 4), more
 * for a rate below 1 so three significant digits stay ("0,0000393"), trailing zeros dropped but two decimals kept:
 * tr "1,0842", "0,029", "32,15", "1,00"; en "1.0842".
 */
export function formatRateValue(rate: string | null | undefined, options: { locale: BusinessFinanceLocale; maxDecimals?: number }): string {
  if (rate === null || rate === undefined || rate.trim() === "") return BUSINESS_EMPTY_VALUE;
  const { digits, scale } = parseDecimal(rate);
  const magnitude = absBig(digits);
  let places = Math.min(12, Math.max(0, options.maxDecimals ?? 4));
  if (magnitude !== 0n && magnitude < pow10(scale)) {
    places = Math.max(places, Math.min(12, scale - String(magnitude).length + 3));
  }
  const rounded = scale > places ? roundDiv(magnitude, pow10(scale - places)) : magnitude * pow10(places - scale);
  const fraction = String(rounded % pow10(places)).padStart(places, "0").replace(/0+$/, "").padEnd(2, "0");
  const whole = groupInteger(rounded / pow10(places), options.locale);
  return `${digits < 0n && rounded !== 0n ? MINUS_SIGN : ""}${whole}${decimalSeparator(options.locale)}${fraction}`;
}

const MONTH_NAMES: Record<BusinessFinanceLocale, { long: readonly string[]; short: readonly string[] }> = {
  tr: {
    long: ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"],
    short: ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"],
  },
  en: {
    long: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
    short: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  },
};
function dayParts(day: BusinessDay): { year: number; month: number; day: number } {
  dayToMs(day);
  return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)), day: Number(day.slice(8, 10)) };
}
/** tr "27 Kas", en "Nov 27". */
export function formatDayShort(day: BusinessDay, locale: BusinessFinanceLocale): string {
  const parts = dayParts(day);
  const name = MONTH_NAMES[locale].short[parts.month - 1];
  return locale === "tr" ? `${parts.day} ${name}` : `${name} ${parts.day}`;
}
/** tr "Kasım 2026", en "November 2026". */
export function formatMonthLabel(month: BusinessMonth, locale: BusinessFinanceLocale): string {
  assertMonth(month);
  return `${MONTH_NAMES[locale].long[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}
/** tr "Kas", en "Nov" (six-month chart labels). */
export function formatMonthShort(month: BusinessMonth, locale: BusinessFinanceLocale): string {
  assertMonth(month);
  return MONTH_NAMES[locale].short[Number(month.slice(5, 7)) - 1];
}
/** tr "Kasım", en "November": a month's name without its year (card texts: "{Ay} bütçesi"). */
export function formatMonthName(month: BusinessMonth, locale: BusinessFinanceLocale): string {
  assertMonth(month);
  return MONTH_NAMES[locale].long[Number(month.slice(5, 7)) - 1];
}
/** tr "30 Kasım", en "November 30": a day inside a sentence ("{gün} tarihinde", never "30 Kas'ta"). */
export function formatDayLong(day: BusinessDay, locale: BusinessFinanceLocale): string {
  const parts = dayParts(day);
  const name = MONTH_NAMES[locale].long[parts.month - 1];
  return locale === "tr" ? `${parts.day} ${name}` : `${name} ${parts.day}`;
}
/** tr "26–27 Kas", "30 Kas – 2 Ara"; en "Nov 26–27", "Nov 30 – Dec 2" (years added when they differ). */
export function formatDayRange(from: BusinessDay, to: BusinessDay, locale: BusinessFinanceLocale): string {
  const a = dayParts(from);
  const b = dayParts(to);
  if (from === to) return formatDayShort(from, locale);
  if (a.year === b.year && a.month === b.month) {
    const name = MONTH_NAMES[locale].short[a.month - 1];
    return locale === "tr" ? `${a.day}${EN_DASH}${b.day} ${name}` : `${name} ${a.day}${EN_DASH}${b.day}`;
  }
  if (a.year === b.year) return `${formatDayShort(from, locale)} ${EN_DASH} ${formatDayShort(to, locale)}`;
  const withYear = (day: BusinessDay, year: number) => (locale === "tr" ? `${formatDayShort(day, locale)} ${year}` : `${formatDayShort(day, locale)}, ${year}`);
  return `${withYear(from, a.year)} ${EN_DASH} ${withYear(to, b.year)}`;
}
/** tr "Kasım 2026 · 1–27 Kas", en "November 2026 · Nov 1–27"; a whole (past) or future month prints its label only. */
export function formatPeriodLabel(month: BusinessMonth, asOf: BusinessDay, locale: BusinessFinanceLocale): string {
  const label = formatMonthLabel(month, locale);
  const view = businessMonthDays(month, asOf);
  if (view.throughDay === null || view.throughDay === view.lastDay) return label;
  return `${label} · ${formatDayRange(view.firstDay, view.throughDay, locale)}`;
}

// ---------------------------------------------------------------------------
// Slugs and recurring keys
// ---------------------------------------------------------------------------

/** Lower-case ASCII slug ("Apple Ads · Örnek uygulama A" → "apple-ads-ornek-uygulama-a"); keys of areas and sources. */
export function businessSlug(text: string, maxLength = 60): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
}
/** `"<category>:<vendor slug>"`: links the months of one recurring invoice (§2.3.5). */
export function businessRecurringKey(category: BusinessLedgerCategory, vendor: string): string {
  return `${category}:${businessSlug(vendor) || "-"}`;
}

// ---------------------------------------------------------------------------
// H2: free text an agent writes carries no number
// ---------------------------------------------------------------------------

/** Any Unicode number character: digits of every script, fractions ("½"), numerals ("Ⅻ") and superscripts. */
const NUMBER_CHARACTER = /\p{N}/u;
/**
 * True when the text holds a number character (H2, 422 `reason_has_numbers`). The one rule for every reason an agent
 * writes: budget drafts, budget requests and connection requests (decision 3 of the phase-1b integration, 2026-11-29).
 */
export function businessTextHasNumbers(text: string | null | undefined): boolean {
  return typeof text === "string" && NUMBER_CHARACTER.test(text);
}
