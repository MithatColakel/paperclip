import { describe, expect, it } from "vitest";
import {
  ADAPTY_FIELD_MAPPING_DEFAULTS, BUSINESS_INGEST_LIMITS, adaptyFieldMappingSchema, businessAreaCreateSchema, businessAreaUpdateSchema,
  businessBudgetCopyMonthSchema, businessBudgetDraftSchema, businessBudgetRequestSchema, businessCampaignBudgetSetSchema,
  businessCampaignMoneySettingsSchema, businessCashBalanceSchema, businessCentsSchema,
  businessConnectionAskSchema, businessConnectionRequestSchema, businessDeviceCheckSchema, businessDeviceIngestSchema, businessDeviceReportSchema,
  businessEntriesQuerySchema, businessEntryCreateSchema, businessEntryVoidSchema, businessFinanceEmptyBodySchema,
  businessFinanceSettingsUpdateSchema, businessFxRatesSetSchema, businessSourceConnectSchema,
  businessAttributionQuerySchema, businessSourceCreateSchema, businessSourceUpdateSchema, majorToCents, resolveAdaptyFieldMapping,
} from "../business-finance.js";
import { ID_1, ID_2 } from "./test-fixtures.js";

describe("business finance validators", () => {
  it("normalizes cents and refuses unknown settings fields", () => {
    expect(businessCentsSchema.parse("2611000")).toBe("2611000.0000000");
    expect(businessCentsSchema.safeParse("-1").success).toBe(false);
    expect(businessFinanceEmptyBodySchema.safeParse({}).success).toBe(true);
    expect(businessFinanceEmptyBodySchema.safeParse({ x: 1 }).success).toBe(false);
    const settings = businessFinanceSettingsUpdateSchema.parse({ verdictDays: 45, verdictBorderlineMin: "0.75", earlySpendMinCents: "20000", agentReaderIds: [ID_1] });
    expect(settings).toMatchObject({ verdictDays: 45, verdictBorderlineMin: "0.75", earlySpendMinCents: "20000.0000000" });
    expect(businessFinanceSettingsUpdateSchema.safeParse({ verdictDays: 50 }).success).toBe(false);
    expect(businessFinanceSettingsUpdateSchema.safeParse({ verdictProfitableMin: "0" }).success).toBe(false);
    expect(businessFinanceSettingsUpdateSchema.safeParse({ budgetWarnPercent: 0 }).success).toBe(false);
    expect(businessFinanceSettingsUpdateSchema.safeParse({ targetConfirmed: false }).success).toBe(false);
    expect(businessFinanceSettingsUpdateSchema.safeParse({ unknown: true }).success).toBe(false);
    // Another currency reaches the service, which answers 422 reporting_currency_fixed.
    expect(businessFinanceSettingsUpdateSchema.parse({ reportingCurrency: "EUR" }).reportingCurrency).toBe("EUR");
  });

  it("accepts exactly one way of connecting a key and never echoes the value", () => {
    expect(businessSourceConnectSchema.safeParse({ credentials: { value: " key " }, expiresAt: null }).success).toBe(true);
    expect(businessSourceConnectSchema.safeParse({ secretId: ID_1 }).success).toBe(true);
    const both = businessSourceConnectSchema.safeParse({ credentials: { value: "VALUE-NOT-ECHOED-123" }, secretId: ID_1 });
    expect(both.success).toBe(false);
    expect(JSON.stringify(both.error?.issues)).not.toContain("VALUE-NOT-ECHOED-123");
    expect(businessSourceConnectSchema.safeParse({ credentials: { value: "   " } }).success).toBe(false);
    expect(businessSourceCreateSchema.safeParse({ service: "adapty", projectId: ID_1 }).success).toBe(true);
    expect(businessSourceCreateSchema.safeParse({ service: "stripe", projectId: ID_1 }).success).toBe(false);
    // Fork (finance) AppsFlyer (doc §8.9): the app id comes with an AppsFlyer source and with no other one.
    expect(businessSourceCreateSchema.parse({ service: "appsflyer", projectId: ID_1, appId: " id1234567890 " }).appId).toBe("id1234567890");
    expect(businessSourceCreateSchema.safeParse({ service: "appsflyer", projectId: ID_1 }).success).toBe(false);
    expect(businessSourceCreateSchema.safeParse({ service: "appsflyer", projectId: ID_1, appId: "1234567890" }).success).toBe(false);
    expect(businessSourceCreateSchema.safeParse({ service: "adapty", projectId: ID_1, appId: "id1234567890" }).success).toBe(false);
    expect(businessSourceUpdateSchema.safeParse({ appId: "id1234567890" }).success).toBe(false);
    expect(businessAttributionQuerySchema.safeParse({ month: "2026-11" }).success).toBe(true);
    expect(businessAttributionQuerySchema.safeParse({ month: "2026-13" }).success).toBe(false);
    expect(businessAttributionQuerySchema.safeParse({ month: "2026-11", projectId: ID_1 }).success).toBe(false);
    expect(businessSourceUpdateSchema.safeParse({ pullLocalTime: "07:00" }).success).toBe(true);
    expect(businessSourceUpdateSchema.safeParse({ pullLocalTime: "11:00" }).success).toBe(false);
    expect(businessSourceUpdateSchema.safeParse({ pullLocalTime: "03:59" }).success).toBe(false);
    expect(businessSourceUpdateSchema.safeParse({ resetProviderLocks: true, lateAfterHours: 36 }).success).toBe(true);
  });

  it("validates and resolves the Adapty field mapping (confirmed meanings, no commission override)", () => {
    // Defaults confirmed by Phase 0 part A: gross / after commission / after commission and tax, refunds netted.
    expect(ADAPTY_FIELD_MAPPING_DEFAULTS.moneyFields).toEqual({ gross: "revenue", afterCommission: "proceeds", afterCommissionAndTax: "net_revenue" });
    expect(ADAPTY_FIELD_MAPPING_DEFAULTS.refundsIncludedInRevenue).toBe(true);
    expect(ADAPTY_FIELD_MAPPING_DEFAULTS.period.newLabels).toEqual(["Activation", "Trial"]);
    expect(ADAPTY_FIELD_MAPPING_DEFAULTS.period.renewalLabels).toEqual(["Renewal 1", "Renewal 2", "Renewal 3", "Renewal 4", "Renewal 5", "Renewals 6+"]);
    expect(ADAPTY_FIELD_MAPPING_DEFAULTS.acquisition).toEqual({ dimension: "attribution_status", adLabels: ["non_organic"], organicLabels: ["organic", "No Data"] });
    expect(resolveAdaptyFieldMapping(null)).toEqual(ADAPTY_FIELD_MAPPING_DEFAULTS);

    expect(adaptyFieldMappingSchema.safeParse({ period: { newLabels: ["First payment"] } }).success).toBe(true);
    expect(adaptyFieldMappingSchema.safeParse({ refundsIncludedInRevenue: true }).success).toBe(true);
    // Refunds are netted by Adapty; "not netted" would subtract them twice.
    expect(adaptyFieldMappingSchema.safeParse({ refundsIncludedInRevenue: false }).success).toBe(false);
    expect(adaptyFieldMappingSchema.safeParse({ period: { extra: 1 } }).success).toBe(false);
    // Removed knobs and a commission override are refused (Small Business Program: fix the rate in Adapty, then re-pull).
    for (const removed of [{ seriesMode: "series" }, { cohortPeriodBase: 1 }, { dateFilter: "array_of_two_days" }, { commissionRate: "0.15" }]) {
      expect(adaptyFieldMappingSchema.safeParse(removed).success, JSON.stringify(removed)).toBe(false);
    }
    // With the defaults applied no label may be both new and renewal, or both ads and without ads (case-insensitive).
    expect(adaptyFieldMappingSchema.safeParse({ period: { newLabels: ["Activation", "renewal 1"] } }).success).toBe(false);
    expect(adaptyFieldMappingSchema.safeParse({ acquisition: { organicLabels: ["organic", "NON_ORGANIC"] } }).success).toBe(false);
    expect(adaptyFieldMappingSchema.safeParse({ acquisition: { adLabels: [] } }).success).toBe(false);

    const resolved = resolveAdaptyFieldMapping({ acquisition: { adLabels: ["paid"] }, period: { otherLabelsAre: "renewal" } });
    expect(resolved.refundsIncludedInRevenue).toBe(true);
    expect(resolved.acquisition).toEqual({ dimension: "attribution_status", adLabels: ["paid"], organicLabels: ["organic", "No Data"] });
    expect(resolved.period.otherLabelsAre).toBe("renewal");
    expect(resolved.moneyFields.gross).toBe("revenue");
  });

  it("validates the device report, check and ingest bodies", () => {
    const kit = { name: "growth-pull", version: "1.1.0", sha256: "a".repeat(64) };
    const pem = "-----BEGIN PUBLIC KEY-----\nMFkw\n-----END PUBLIC KEY-----\n";
    expect(businessDeviceReportSchema.safeParse({ kind: "keys", kit, providerPublicKeyPem: pem, providerKeyReused: false, devicePublicKeyPem: pem }).success).toBe(true);
    expect(businessDeviceReportSchema.safeParse({ kind: "failure", kit, code: "node_missing" }).success).toBe(true);
    expect(businessDeviceReportSchema.safeParse({ kind: "failure", kit, code: "boom" }).success).toBe(false);
    expect(businessDeviceReportSchema.safeParse({ kind: "keys", kit, providerPublicKeyPem: pem, providerKeyReused: false, devicePublicKeyPem: pem, token: "x" }).success).toBe(false);
    const checkBody = {
      kit: { name: "growth-pull", version: "1.1.0" },
      scope: { accountCount: 1, roles: ["API Account Read Only"], readOk: true, campaignsSeen: 2, currency: "usd", timeZone: "America/New_York" },
    };
    const check = businessDeviceCheckSchema.parse(checkBody);
    expect(check.credentialExpiresAt).toBeNull();
    expect(check.scope.currency).toBe("USD");
    // Strict: no exit-address block exists (owner, 2026-11-15), so an `egress` field is refused.
    expect(businessDeviceCheckSchema.safeParse({ ...checkBody, egress: { checked: true, matched: true } }).success).toBe(false);
    const ingest = businessDeviceIngestSchema.parse({
      batchKey: "0f6d7c1e-3b7a-4a55-9d1e-2c8f7f9b1a20",
      window: { from: "2026-11-21", to: "2026-11-27" },
      currency: "USD",
      accountTimeZone: "UTC",
      rows: [
        { day: "2026-11-27", campaignId: "1500000001", campaignName: "ABD genel arama", country: "US", spend: "44.10", impressions: 1830, taps: 21, installs: 9, tapInstalls: 7 },
        { day: "2026-11-26", campaignId: "1500000001", spend: "0.5", taps: 0, installs: 0 },
      ],
      campaigns: [{ campaignId: "1500000001", name: "ABD genel arama", status: "ENABLED" }],
    });
    expect(ingest.rows[0].tapInstalls).toBe(7);
    expect(ingest.rows[1].tapInstalls).toBeUndefined();
    expect(ingest.rows[1].country).toBeNull();
    expect(majorToCents(ingest.rows[0].spend)).toBe("4410.0000000");
    const base = { batchKey: ID_1, window: { from: "2026-11-21", to: "2026-11-27" }, currency: "USD", accountTimeZone: "UTC" };
    expect(businessDeviceIngestSchema.parse({ ...base, rows: [] }).campaigns).toEqual([]);
    expect(businessDeviceIngestSchema.safeParse({ ...base, rows: [{ day: "2026-11-27", campaignId: "bad id", spend: "1", taps: 0, installs: 0 }] }).success).toBe(false);
    expect(businessDeviceIngestSchema.safeParse({ ...base, rows: [{ day: "2026-11-27", campaignId: "c1", spend: "1.1234567", taps: 0, installs: 0 }] }).success).toBe(false);
    expect(businessDeviceIngestSchema.safeParse({ ...base, rows: [{ day: "2026-11-27", campaignId: "c1", spend: "1", taps: 1.5, installs: 0 }] }).success).toBe(false);
    expect(businessDeviceIngestSchema.safeParse({ ...base, rows: [{ day: "2026-11-27", campaignId: "c1", spend: "1", taps: 1, installs: 1, tapInstalls: -1 }] }).success).toBe(false);
  });

  it("leaves a device batch's row count to the 2 MB body limit and the batch writer's coded cap (review1a #3)", () => {
    const base = { batchKey: ID_1, window: { from: "2026-11-21", to: "2026-11-27" }, currency: "USD", accountTimeZone: "UTC" };
    // The smallest row the schema accepts: with its comma, `deviceRows` of them are more than a 2 MB body holds, so the
    // body limit (413 device_body_too_large) refuses before the batch writer's cap (422 ingest_rows_invalid) could.
    const smallest = { day: "2026-11-27", campaignId: "1", spend: "0", taps: 0, installs: 0 };
    expect(businessDeviceIngestSchema.safeParse({ ...base, rows: [{ ...smallest, campaignId: "" }] }).success).toBe(false);
    expect((JSON.stringify(smallest).length + 1) * BUSINESS_INGEST_LIMITS.deviceRows).toBeGreaterThan(BUSINESS_INGEST_LIMITS.deviceBodyBytes);
    // No zod row cap (its refusal would be a 400 without a code): more rows than the old 5,000 parse.
    const rows = Array.from({ length: BUSINESS_INGEST_LIMITS.deviceRows + 1 }, () => smallest);
    expect(businessDeviceIngestSchema.safeParse({ ...base, rows }).success).toBe(true);
  });

  it("leaves a device batch's campaign count to the batch writer's coded cap of 5,000 (review1a decision 4)", () => {
    const base = { batchKey: ID_1, window: { from: "2026-11-21", to: "2026-11-27" }, currency: "USD", accountTimeZone: "UTC", rows: [] };
    expect(BUSINESS_INGEST_LIMITS.campaignRows).toBe(5_000);
    // No zod campaign cap (its refusal would be a 400 without a code): the writer refuses more with 422 ingest_rows_invalid.
    const campaigns = Array.from({ length: BUSINESS_INGEST_LIMITS.campaignRows + 1 }, (_, index) => ({ campaignId: String(1_500_000_000 + index), name: "Örnek kampanya" }));
    expect(businessDeviceIngestSchema.safeParse({ ...base, campaigns }).success).toBe(true);
    // Each entry keeps its shape rules.
    expect(businessDeviceIngestSchema.safeParse({ ...base, campaigns: [{ campaignId: "bad id", name: "Örnek kampanya" }] }).success).toBe(false);
  });

  it("validates areas", () => {
    expect(businessAreaCreateSchema.safeParse({ name: "Apple Ads · Örnek uygulama A", channel: "apple_ads", projectId: ID_1 }).success).toBe(true);
    expect(businessAreaCreateSchema.safeParse({ name: "Kreatif üretim", channel: "creative", projectId: null, key: "Kreatif" }).success).toBe(false);
    expect(businessAreaUpdateSchema.safeParse({ key: "new-key" }).success).toBe(false);
    expect(businessAreaUpdateSchema.safeParse({ returnTargetRatio: "1.2" }).success).toBe(true);
  });

  it("validates the ledger query", () => {
    const parsed = businessEntriesQuerySchema.parse({ month: "2026-11", category: "servers, tools", limit: "20" });
    expect(parsed.category).toEqual(["servers", "tools"]);
    expect(parsed.limit).toBe(20);
    expect(businessEntriesQuerySchema.parse({}).limit).toBe(50);
    expect(businessEntriesQuerySchema.safeParse({ from: "2026-09-01", to: "2026-11-30" }).success).toBe(true);
    expect(businessEntriesQuerySchema.safeParse({ from: "2026-09-01", to: "2026-12-02" }).success).toBe(false);
    expect(businessEntriesQuerySchema.safeParse({ month: "2026-11", from: "2026-11-01", to: "2026-11-02" }).success).toBe(false);
    expect(businessEntriesQuerySchema.safeParse({ from: "2026-11-01" }).success).toBe(false);
    expect(businessEntriesQuerySchema.safeParse({ from: "2026-11-05", to: "2026-11-01" }).success).toBe(false);
    expect(businessEntriesQuerySchema.safeParse({ from: "2026-02-30", to: "2026-03-01" }).success).toBe(false);
    expect(businessEntriesQuerySchema.safeParse({ category: "servers,salary" }).success).toBe(false);
    expect(businessEntriesQuerySchema.safeParse({ projectId: "shared" }).success).toBe(true);
    expect(businessEntriesQuerySchema.safeParse({ limit: "101" }).success).toBe(false);
  });

  it("validates manual entries and voids", () => {
    const entry = { day: "2026-11-02", direction: "expense", category: "servers", amount: "412.00", currency: "eur", certainty: "estimated", vendor: "Hetzner", recurring: true };
    expect(businessEntryCreateSchema.parse(entry).currency).toBe("EUR");
    expect(businessEntryCreateSchema.safeParse({ ...entry, direction: "income" }).success).toBe(false);
    expect(businessEntryCreateSchema.safeParse({ ...entry, amount: "0" }).success).toBe(false);
    expect(businessEntryCreateSchema.safeParse({ ...entry, amount: "12.345" }).success).toBe(false);
    expect(businessEntryCreateSchema.safeParse({ ...entry, day: "2026-11-31" }).success).toBe(false);
    expect(businessEntryCreateSchema.safeParse({ ...entry, category: "payroll" }).success).toBe(false);
    expect(businessEntryVoidSchema.safeParse({ reason: "Yanlış tutar", replacement: { ...entry, amount: "400" } }).success).toBe(true);
    expect(businessEntryVoidSchema.safeParse({ reason: "" }).success).toBe(false);
  });

  it("validates exchange rates and budgets", () => {
    expect(businessFxRatesSetSchema.safeParse({ rates: [{ day: "2026-11-02", currency: "EUR", usdPerUnit: "1.05" }] }).success).toBe(true);
    expect(businessFxRatesSetSchema.safeParse({ rates: [{ day: "2026-11-02", currency: "USD", usdPerUnit: "1" }] }).success).toBe(false);
    expect(businessFxRatesSetSchema.safeParse({ rates: [{ day: "2026-11-02", currency: "EUR", usdPerUnit: "0.1234567890123" }] }).success).toBe(false);
    expect(businessFxRatesSetSchema.safeParse({ rates: [
      { day: "2026-11-02", currency: "EUR", usdPerUnit: "1.05" },
      { day: "2026-11-02", currency: "eur", usdPerUnit: "1.06" },
    ] }).success).toBe(false);
    expect(businessBudgetDraftSchema.safeParse({ areaId: ID_1, month: "2026-12", amountCents: "600000" }).success).toBe(true);
    expect(businessBudgetDraftSchema.safeParse({ areaId: ID_1, amountCents: "600000" }).success).toBe(false);
    expect(businessBudgetDraftSchema.safeParse({ areaId: ID_1, roadmapItemId: ID_2, month: "2026-12", amountCents: "1" }).success).toBe(false);
    expect(businessBudgetDraftSchema.safeParse({ roadmapItemId: ID_2, amountCents: "60000" }).success).toBe(true);
    expect(businessBudgetDraftSchema.safeParse({ roadmapItemId: ID_2, month: "2026-12", amountCents: "60000" }).success).toBe(false);
    const request = { areaId: ID_1, month: "2026-12", amountCents: "600000", reason: "Körfez ülkeleri günlük tavana takılıyor", expected: { newSubscribersPerMonth: 250, ratio60Min: "1.20" } };
    expect(businessBudgetRequestSchema.safeParse(request).success).toBe(true);
    expect(businessBudgetRequestSchema.safeParse({ ...request, amountCents: "0" }).success).toBe(false);
    expect(businessBudgetRequestSchema.safeParse({ ...request, reason: "" }).success).toBe(false);
    expect(businessBudgetRequestSchema.safeParse({ ...request, campaignIds: Array(21).fill(ID_2) }).success).toBe(false);
    // Phase-2 integration, decision 7: campaigns stay optional on the server (none, or an empty list); the dialog only suggests them.
    expect(businessBudgetRequestSchema.safeParse({ ...request, campaignIds: [] }).success).toBe(true);
    expect(businessBudgetRequestSchema.parse(request).campaignIds).toBeUndefined();
    // Phase-2 integration: a Paperclip campaign's own budget has no month and names no ad campaign (its budget pays for
    // the preparation; ad spend has its area's budget).
    const campaignRequest = { roadmapItemId: ID_2, amountCents: "60000", reason: "Yılbaşı hazırlığı" };
    expect(businessBudgetRequestSchema.safeParse(campaignRequest).success).toBe(true);
    expect(businessBudgetRequestSchema.safeParse({ ...campaignRequest, campaignIds: [] }).success).toBe(true);
    const named = businessBudgetRequestSchema.safeParse({ ...campaignRequest, campaignIds: [ID_1] });
    expect(named.success).toBe(false);
    expect(named.error?.issues.map((issue) => issue.path.join("."))).toEqual(["campaignIds"]);
    expect(businessBudgetRequestSchema.safeParse({ ...campaignRequest, month: "2026-12" }).success).toBe(false);
    expect(businessCampaignBudgetSetSchema.safeParse({ amountCents: "60000", targetRatio: null, note: "Yeni plan" }).success).toBe(true);
    expect(businessCampaignBudgetSetSchema.safeParse({ amountCents: "60000", targetRatio: "abc" }).success).toBe(false);
    expect(businessBudgetCopyMonthSchema.safeParse({ fromMonth: "2026-11", toMonth: "2026-11" }).success).toBe(false);
    expect(businessConnectionRequestSchema.safeParse({ service: "apple_ads", projectId: ID_1 }).success).toBe(true);
    // An agent always names the product.
    expect(businessConnectionRequestSchema.safeParse({ service: "apple_ads" }).success).toBe(false);
    expect(businessCampaignMoneySettingsSchema.safeParse({ screens: Array(11).fill({ sourceId: ID_1, filter: "flow_id", externalId: "f1", label: "Black Friday" }) }).success).toBe(false);
    expect(businessCashBalanceSchema.parse({ amountCents: "-120000", day: "2026-11-30" }).amountCents).toBe("-120000.0000000");
  });
});

describe("a person's connection request (owner request 2026-11-30)", () => {
  it("takes the service, an optional product and an optional short note, and nothing else", () => {
    expect(businessConnectionAskSchema.parse({ service: "appsflyer" })).toEqual({ service: "appsflyer" });
    expect(businessConnectionAskSchema.parse({ service: "adapty", projectId: ID_1, reason: "  Getiri için 2 uygulama  " }))
      .toEqual({ service: "adapty", projectId: ID_1, reason: "Getiri için 2 uygulama" });
    expect(businessConnectionAskSchema.safeParse({ service: "appsflyer", projectId: "not-a-uuid" }).success).toBe(false);
    expect(businessConnectionAskSchema.safeParse({ service: "appsflyer", reason: "x".repeat(301) }).success).toBe(false);
    expect(businessConnectionAskSchema.safeParse({ service: "unknown" }).success).toBe(false);
    expect(businessConnectionAskSchema.safeParse({}).success).toBe(false);
    // Strict: no key value, app id or anything else rides along.
    expect(businessConnectionAskSchema.safeParse({ service: "appsflyer", value: "secret" }).success).toBe(false);
    expect(businessConnectionAskSchema.safeParse({ service: "appsflyer", appId: "id1234567890" }).success).toBe(false);
  });
});
