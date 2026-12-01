import { describe, expect, it } from "vitest";
import {
  BUSINESS_ATTENTION_KINDS, BUSINESS_ATTENTION_SEVERITY, BUSINESS_CATEGORY_AREA_CHANNELS,
  BUSINESS_DEFAULT_VERDICT_RULE, BUSINESS_DEVICE_NONCE_PATTERN, BUSINESS_FINANCE_ERROR_CODES,
  BUSINESS_FINANCE_SETTINGS_DEFAULTS, BUSINESS_INCOME_CATEGORIES, BUSINESS_LEDGER_CATEGORIES,
  BUSINESS_LEDGER_CATEGORY_KEYS, BUSINESS_MANUAL_CATEGORIES, BUSINESS_MARKETING_CATEGORIES, BUSINESS_MEASURE_METRICS,
  BUSINESS_MEASURE_METRIC_KEYS, BUSINESS_NEGATIVE_CATEGORIES, BUSINESS_SOURCE_SERVICES, BUSINESS_SOURCE_SERVICE_KEYS,
  BUSINESS_SUBSCRIPTION_CATEGORIES, buildBusinessAgentCostEntry, buildBusinessDeviceCanonicalString,
  businessCategoryAllowsChannel, businessRecurringKey, businessSlug, businessSourceCarriesMoney, businessSourceNeedsAppId,
  businessSourceProvision, businessVerdictRule, isAppsflyerAppId,
  businessVerdictThresholdsValid, effectiveCertainty, isBusinessCategoryCounted, isBusinessSourceServiceCreatable,
} from "../business-finance.js";
import { usd } from "./test-fixtures.js";

describe("business finance constants", () => {
  it("keeps the key tuples equal to their metadata records", () => {
    expect([...BUSINESS_LEDGER_CATEGORY_KEYS]).toEqual(Object.keys(BUSINESS_LEDGER_CATEGORIES));
    expect([...BUSINESS_SOURCE_SERVICE_KEYS]).toEqual(Object.keys(BUSINESS_SOURCE_SERVICES));
    expect([...BUSINESS_MEASURE_METRIC_KEYS]).toEqual(Object.keys(BUSINESS_MEASURE_METRICS));
  });

  it("derives the category groups from the ledger metadata", () => {
    expect(BUSINESS_NEGATIVE_CATEGORIES).toEqual(["store_tax", "refunds", "store_commission"]);
    expect(BUSINESS_SUBSCRIPTION_CATEGORIES).toEqual(["customers_paid", "store_tax", "refunds", "store_commission"]);
    expect(BUSINESS_INCOME_CATEGORIES).toEqual(["customers_paid", "store_tax", "refunds", "store_commission", "in_app_ads", "other_income"]);
    expect(BUSINESS_MARKETING_CATEGORIES).toEqual(Object.keys(BUSINESS_CATEGORY_AREA_CHANNELS));
    for (const category of BUSINESS_SUBSCRIPTION_CATEGORIES) expect(BUSINESS_MANUAL_CATEGORIES).not.toContain(category);
    expect(BUSINESS_MANUAL_CATEGORIES).toContain("in_app_ads");
  });

  it("keeps the source services in their fixed modes and limits what each may write", () => {
    const modes = Object.fromEntries(Object.entries(BUSINESS_SOURCE_SERVICES).map(([key, meta]) => [key, meta.mode]));
    expect(modes).toEqual({
      adapty: "server_pull", apple_ads: "device_push", manual_expenses: "manual", manual_income: "manual", paperclip_costs: "internal",
      app_store_payouts: "device_push", meta_ads: "server_pull", google_ads: "server_pull", tiktok_ads: "server_pull",
      appsflyer: "server_pull", admob: "server_pull", digitalocean: "server_pull",
    });
    expect(businessSourceProvision("apple_ads")?.ledger).toEqual(["ad_spend"]);
    expect(businessSourceProvision("adapty")?.ledger).not.toContain("ad_spend");
    expect(businessSourceProvision("manual_expenses")).toBeNull();
    expect(isBusinessSourceServiceCreatable("adapty")).toBe(true);
    expect(isBusinessSourceServiceCreatable("meta_ads")).toBe(false);
  });

  // Fork (finance) AppsFlyer (2026-11-30, doc §8.9): attribution counts per app, never money.
  it("lets an AppsFlyer source write attribution rows only, and keeps it out of the money sources", () => {
    expect(isBusinessSourceServiceCreatable("appsflyer")).toBe(true);
    expect(businessSourceProvision("appsflyer")).toEqual({ ledger: [], measures: [], campaigns: false, cohorts: false, storeReport: false, attribution: true });
    expect(businessSourceProvision("adapty")?.attribution).toBeUndefined();
    expect(businessSourceProvision("apple_ads")?.attribution).toBeUndefined();
    // Fork (finance) AdMob and DigitalOcean (2026-12-01): in-app ad income and server cost carry money too.
    expect(BUSINESS_SOURCE_SERVICE_KEYS.filter((service) => businessSourceCarriesMoney(service)))
      .toEqual(["adapty", "apple_ads", "app_store_payouts", "admob", "digitalocean"]);
    expect(businessSourceCarriesMoney("appsflyer")).toBe(false);
    expect(BUSINESS_SOURCE_SERVICE_KEYS.filter((service) => businessSourceNeedsAppId(service))).toEqual(["appsflyer", "admob"]);
    expect(BUSINESS_FINANCE_ERROR_CODES.source_app_taken).toBe(409);
  });

  it("reads an AppsFlyer app id as `id` and digits, at most 32 characters", () => {
    for (const ok of ["id1", "id1234567890"]) expect(isAppsflyerAppId(ok), ok).toBe(true);
    for (const bad of ["1234567890", "ID1234567890", "id", "id12a", " id12", "id12 ", `id${"1".repeat(31)}`, 12, null]) {
      expect(isAppsflyerAppId(bad), String(bad)).toBe(false);
    }
  });

  it("maps error codes to their HTTP status and every attention kind to a severity", () => {
    expect(BUSINESS_FINANCE_ERROR_CODES.invalid_query).toBe(400);
    expect(BUSINESS_FINANCE_ERROR_CODES.device_nonce_reused).toBe(401);
    expect(BUSINESS_FINANCE_ERROR_CODES.source_scope).toBe(403);
    expect(BUSINESS_FINANCE_ERROR_CODES.business_finance_secret_shared).toBe(409);
    expect(BUSINESS_FINANCE_ERROR_CODES.device_body_too_large).toBe(413);
    expect(BUSINESS_FINANCE_ERROR_CODES.reason_has_numbers).toBe(422);
    // Decision 5 of the phase-1b integration: one live area per channel and product.
    expect(BUSINESS_FINANCE_ERROR_CODES.area_channel_product_taken).toBe(409);
    // Phase-3 integration, decision 6: the month close and cash routes' body and balance-day refusals carry a code.
    expect(BUSINESS_FINANCE_ERROR_CODES.invalid_body).toBe(400);
    expect(BUSINESS_FINANCE_ERROR_CODES.cash_balance_day_out_of_range).toBe(400);
    for (const kind of BUSINESS_ATTENTION_KINDS) expect(["high", "normal"]).toContain(BUSINESS_ATTENTION_SEVERITY[kind]);
  });

  it("keeps the plan §11 defaults", () => {
    expect(BUSINESS_FINANCE_SETTINGS_DEFAULTS).toMatchObject({
      reportingCurrency: "USD", timeZone: "Europe/Istanbul", incomeBasis: "net", includeSalaries: false, includeFixedCosts: false,
      verdictDays: 60, verdictProfitableMin: "1.0000", verdictBorderlineMin: "0.8000", earlyAgeDays: 30, earlySpendMinCents: usd(200),
      budgetWarnPercent: 80,
    });
    expect(BUSINESS_DEFAULT_VERDICT_RULE.verdictDays).toBe(60);
  });

  it("answers the category, channel, certainty and threshold helpers", () => {
    expect(isBusinessCategoryCounted("salaries", { includeSalaries: false, includeFixedCosts: false })).toBe(false);
    expect(isBusinessCategoryCounted("salaries", { includeSalaries: true, includeFixedCosts: false })).toBe(true);
    expect(isBusinessCategoryCounted("fixed_other", { includeSalaries: true, includeFixedCosts: false })).toBe(false);
    expect(isBusinessCategoryCounted("servers", { includeSalaries: false, includeFixedCosts: false })).toBe(true);
    expect(businessCategoryAllowsChannel("ad_spend", "apple_ads")).toBe(true);
    expect(businessCategoryAllowsChannel("ad_spend", "creative")).toBe(false);
    expect(businessCategoryAllowsChannel("creative", "creative")).toBe(true);
    expect(businessCategoryAllowsChannel("servers", "other")).toBe(false);
    expect(effectiveCertainty({ fxEstimated: true, certainty: "final" })).toBe("estimated");
    expect(effectiveCertainty({ fxEstimated: false, certainty: "final" })).toBe("final");
    expect(businessVerdictThresholdsValid("0.8000", "1.0000")).toBe(true);
    expect(businessVerdictThresholdsValid("1.0", "1.0000")).toBe(false);
    expect(businessVerdictThresholdsValid("0", "1")).toBe(false);
    expect(businessVerdictRule(BUSINESS_FINANCE_SETTINGS_DEFAULTS, "1.2000").profitableMin).toBe("1.2000");
    expect(businessVerdictRule(BUSINESS_FINANCE_SETTINGS_DEFAULTS).profitableMin).toBe("1.0000");
  });

  it("builds slugs, recurring keys and the virtual AI-cost row", () => {
    expect(businessSlug("Apple Ads · Örnek uygulama A")).toBe("apple-ads-ornek-uygulama-a");
    expect(businessSlug("İçerik ve influencer")).toBe("icerik-ve-influencer");
    expect(businessSlug("Şirket Ğüç ılık")).toBe("sirket-guc-ilik");
    expect(businessRecurringKey("servers", "Hetzner")).toBe("servers:hetzner");
    expect(businessRecurringKey("tools", "!!!")).toBe("tools:-");
    const entry = buildBusinessAgentCostEntry("2026-11-27", "164000");
    expect(entry).toMatchObject({ id: "agent-cost:2026-11-27", virtual: true, category: null, pnlGroup: "ai_agents", usdCents: "164000.0000000" });
  });

  it("builds the device canonical string of the doc example", () => {
    const canonical = buildBusinessDeviceCanonicalString({
      method: "get",
      pathWithQuery: "/api/companies/11111111-2222-4333-8444-555555555555/business-finance/device/status",
      timestamp: "1795842000",
      nonce: "q1w2e3r4t5y6u7i8o9p0aZ",
      bodySha256Hex: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    });
    expect(canonical).toBe([
      "PCF1",
      "GET",
      "/api/companies/11111111-2222-4333-8444-555555555555/business-finance/device/status",
      "1795842000",
      "q1w2e3r4t5y6u7i8o9p0aZ",
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    ].join("\n"));
    expect(BUSINESS_DEVICE_NONCE_PATTERN.test("q1w2e3r4t5y6u7i8o9p0aZ")).toBe(true);
    expect(BUSINESS_DEVICE_NONCE_PATTERN.test("short")).toBe(false);
  });
});
