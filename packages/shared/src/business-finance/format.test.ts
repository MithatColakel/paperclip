import { describe, expect, it } from "vitest";
import {
  BUSINESS_EMPTY_VALUE, businessFinanceLocale, businessTextHasNumbers, formatCount, formatCurrencyCents, formatDayLong, formatDayRange,
  formatDayShort, formatMoneyCents, formatMonthLabel, formatMonthName, formatMonthShort, formatPercent, formatPeriodLabel, formatRateValue,
  formatRatio, formatThousands,
} from "../business-finance.js";
import { AS_OF, EN, MINUS, MONTH, NBSP, TR, usd } from "./test-fixtures.js";

describe("business finance formatting", () => {
  it("formats money in Turkish and English", () => {
    expect(formatMoneyCents(usd(26110), TR)).toBe(`26.110${NBSP}$`);
    expect(formatMoneyCents(usd("44.10"), { ...TR, decimals: 2 })).toBe(`44,10${NBSP}$`);
    expect(formatMoneyCents(usd(-2400), TR)).toBe(`${MINUS}2.400${NBSP}$`);
    expect(formatMoneyCents(usd(1500), { ...TR, sign: "always" })).toBe(`+1.500${NBSP}$`);
    expect(formatMoneyCents(usd(26110), EN)).toBe("$26,110");
    expect(formatMoneyCents(usd("44.10"), { ...EN, decimals: 2 })).toBe("$44.10");
    expect(formatMoneyCents(usd(-2400), EN)).toBe(`${MINUS}$2,400`);
    expect(formatMoneyCents(usd(1500), { ...EN, sign: "always" })).toBe("+$1,500");
  });

  it("groups four digits, rounds once and never prints a minus zero", () => {
    expect(formatMoneyCents(usd(1130), TR)).toBe(`1.130${NBSP}$`);
    expect(formatMoneyCents(usd(1234567), TR)).toBe(`1.234.567${NBSP}$`);
    expect(formatMoneyCents(usd(1234567), EN)).toBe("$1,234,567");
    expect(formatMoneyCents(usd("26110.50"), TR)).toBe(`26.111${NBSP}$`);
    expect(formatMoneyCents(usd("-0.50"), TR)).toBe(`${MINUS}1${NBSP}$`);
    expect(formatMoneyCents(usd("-0.49"), TR)).toBe(`0${NBSP}$`);
    expect(formatMoneyCents(usd("-0.49"), { ...TR, sign: "always" })).toBe(`0${NBSP}$`);
    expect(formatMoneyCents(usd("-44.105"), { ...TR, decimals: 2 })).toBe(`${MINUS}44,11${NBSP}$`);
    expect(formatMoneyCents(usd("212.70"), { ...TR, decimals: 2, sign: "always" })).toBe(`+212,70${NBSP}$`);
    expect(formatMoneyCents(null, TR)).toBe(BUSINESS_EMPTY_VALUE);
  });

  it("formats ratios with two decimals", () => {
    expect(formatRatio("1.2923", TR)).toBe(`1,29${NBSP}$`);
    expect(formatRatio("1.2923", EN)).toBe("$1.29");
    expect(formatRatio("0.6199", TR)).toBe(`0,62${NBSP}$`);
    expect(formatRatio("1.0541", TR)).toBe(`1,05${NBSP}$`);
    expect(formatRatio("0.0050", TR)).toBe(`0,01${NBSP}$`);
    expect(formatRatio("-0.1250", EN)).toBe(`${MINUS}$0.13`);
    expect(formatRatio(null, TR)).toBe(BUSINESS_EMPTY_VALUE);
  });

  it("formats percents: whole numbers, one decimal below 10 when needed", () => {
    expect(formatPercent("43", TR)).toBe("%43");
    expect(formatPercent("43", EN)).toBe("43%");
    expect(formatPercent("1.2", TR)).toBe("%1,2");
    expect(formatPercent("1.2", EN)).toBe("1.2%");
    expect(formatPercent("11", { ...TR, sign: "always" })).toBe("+%11");
    expect(formatPercent("11", { ...EN, sign: "always" })).toBe("+11%");
    expect(formatPercent("-5", TR)).toBe(`${MINUS}%5`);
    expect(formatPercent("-5", EN)).toBe(`${MINUS}5%`);
    expect(formatPercent("12.5", TR)).toBe("%13");
    expect(formatPercent("45.7627", TR)).toBe("%46");
    expect(formatPercent("6.3636", TR)).toBe("%6,4");
    expect(formatPercent("7.04", TR)).toBe("%7");
    expect(formatPercent("9.96", TR)).toBe("%10");
    expect(formatPercent("0.04", TR)).toBe("%0");
    expect(formatPercent("0", { ...TR, sign: "always" })).toBe("%0");
    expect(formatPercent(37, TR)).toBe("%37");
    expect(formatPercent(null, TR)).toBe(BUSINESS_EMPTY_VALUE);
  });

  it("formats counts and thousands", () => {
    expect(formatCount(1842, TR)).toBe("1.842");
    expect(formatCount(1040, { ...TR, sign: "always" })).toBe("+1.040");
    expect(formatCount(-820, TR)).toBe(`${MINUS}820`);
    expect(formatCount(1842, EN)).toBe("1,842");
    expect(formatCount(0, { ...TR, sign: "always" })).toBe("0");
    expect(formatCount(3180n, TR)).toBe("3.180");
    expect(formatThousands(usd(26110), TR)).toBe("26,1");
    expect(formatThousands(usd(26110), EN)).toBe("26.1");
    expect(formatThousands(usd(14910), TR)).toBe("14,9");
    expect(formatThousands(usd(-7760), TR)).toBe(`${MINUS}7,8`);
    expect(formatThousands(usd(1234567), TR)).toBe("1.234,6");
    expect(formatThousands(usd(1234567), EN)).toBe("1,234.6");
  });

  it("formats days, months and periods", () => {
    expect(formatDayShort("2026-11-27", "tr")).toBe("27 Kas");
    expect(formatDayShort("2026-11-27", "en")).toBe("Nov 27");
    expect(formatMonthLabel("2026-11", "tr")).toBe("Kasım 2026");
    expect(formatMonthLabel("2026-11", "en")).toBe("November 2026");
    expect(formatMonthShort("2026-06", "tr")).toBe("Haz");
    expect(formatMonthShort("2026-08", "tr")).toBe("Ağu");
    // Card sentences (doc §10): a month's name alone and a day inside a sentence ("30 Kasım tarihinde").
    expect(formatMonthName("2026-12", "tr")).toBe("Aralık");
    expect(formatMonthName("2026-12", "en")).toBe("December");
    expect(formatDayLong("2026-11-30", "tr")).toBe("30 Kasım");
    expect(formatDayLong("2026-08-01", "en")).toBe("August 1");
    expect(() => formatMonthName("2026-13", "tr")).toThrow();
    expect(formatDayRange("2026-11-26", "2026-11-27", "tr")).toBe("26–27 Kas");
    expect(formatDayRange("2026-11-26", "2026-11-27", "en")).toBe("Nov 26–27");
    expect(formatDayRange("2026-11-30", "2026-12-02", "tr")).toBe("30 Kas – 2 Ara");
    expect(formatDayRange("2026-11-30", "2026-12-02", "en")).toBe("Nov 30 – Dec 2");
    expect(formatDayRange("2026-12-30", "2027-01-02", "tr")).toBe("30 Ara 2026 – 2 Oca 2027");
    expect(formatDayRange("2026-12-30", "2027-01-02", "en")).toBe("Dec 30, 2026 – Jan 2, 2027");
    expect(formatDayRange("2026-11-27", "2026-11-27", "tr")).toBe("27 Kas");
    expect(formatPeriodLabel(MONTH, AS_OF, "tr")).toBe("Kasım 2026 · 1–27 Kas");
    expect(formatPeriodLabel(MONTH, AS_OF, "en")).toBe("November 2026 · Nov 1–27");
    expect(formatPeriodLabel("2026-10", AS_OF, "tr")).toBe("Ekim 2026");
    expect(formatPeriodLabel(MONTH, "2026-11-01", "tr")).toBe("Kasım 2026 · 1 Kas");
    expect(formatPeriodLabel("2026-12", AS_OF, "tr")).toBe("Aralık 2026");
    expect(businessFinanceLocale("tr-TR")).toBe("tr");
    expect(businessFinanceLocale("en-GB")).toBe("en");
    expect(businessFinanceLocale(undefined)).toBe("en");
  });

  it("formats a ledger row's original amount in its own currency and an exchange rate (Kayıtlar, Kurlar)", () => {
    expect(formatCurrencyCents("41200.0000000", "EUR", TR)).toBe(`412,00${NBSP}EUR`);
    expect(formatCurrencyCents("41200.0000000", "EUR", EN)).toBe(`EUR${NBSP}412.00`);
    expect(formatCurrencyCents("-123450.0000000", "TRY", TR)).toBe(`${MINUS}1.234,50${NBSP}TRY`);
    expect(formatCurrencyCents("100000.0000000", "JPY", { ...TR, sign: "always" })).toBe(`+1.000,00${NBSP}JPY`);
    expect(formatCurrencyCents("4410.0000000", "USD", TR)).toBe(`44,10${NBSP}$`);
    expect(formatCurrencyCents("-0.4000000", "EUR", TR)).toBe(`0,00${NBSP}EUR`);
    expect(formatCurrencyCents(null, "EUR", TR)).toBe(BUSINESS_EMPTY_VALUE);
    expect(formatRateValue("1.084200000000", TR)).toBe("1,0842");
    expect(formatRateValue("1.0842", EN)).toBe("1.0842");
    expect(formatRateValue("0.029", TR)).toBe("0,029");
    expect(formatRateValue("32.150000000000", TR)).toBe("32,15");
    expect(formatRateValue("34.482758620690", TR)).toBe("34,4828");
    expect(formatRateValue("1", TR)).toBe("1,00");
    expect(formatRateValue("0.000039312345", TR)).toBe("0,0000393");
    expect(formatRateValue("1234.5", EN)).toBe("1,234.50");
    expect(formatRateValue("0.123456789", { ...TR, maxDecimals: 6 })).toBe("0,123457");
    expect(formatRateValue(null, TR)).toBe(BUSINESS_EMPTY_VALUE);
  });

  it("finds a number character in any script, so an agent's reason carries none (H2, decision 3)", () => {
    expect(businessTextHasNumbers("Körfez kampanyası tavana takılıyor")).toBe(false);
    expect(businessTextHasNumbers("Tavan 150 $ artsın")).toBe(true);
    expect(businessTextHasNumbers("٣ kampanya")).toBe(true);
    // Not a decimal digit (\p{Nd}), still a number (\p{N}): fractions, Roman numerals, superscripts.
    expect(businessTextHasNumbers("½ daha")).toBe(true);
    expect(businessTextHasNumbers("Ⅻ. ay")).toBe(true);
    expect(businessTextHasNumbers("x²")).toBe(true);
    expect(businessTextHasNumbers("")).toBe(false);
    expect(businessTextHasNumbers(null)).toBe(false);
    expect(businessTextHasNumbers(undefined)).toBe(false);
  });
});
