import { pgTable, uuid, text, timestamp, integer, numeric, date, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { companies } from "./companies.js";
import { businessCampaigns, businessDataSources } from "./business_finance.js";

/**
 * Fork (finance, owner 2026-12-03 "kelime bazlı o kampanyanın ne kadar başarılı olduğunu"): an Apple Ads keyword's
 * numbers for one report day and country, as the app's device sends them (`keywordRows` of `POST /device/ingest`).
 * Not money of the books: nothing here reaches the ledger, the P&L or the budgets; the campaign's spend stays its
 * campaign rows'. `spend_cents` is in the report's currency (`currency`). The batch writer replaces a source's keyword
 * rows for the days of a batch that carries `keywordRows` (authoritative for its window, like the other source rows);
 * a batch without the field leaves them alone. doc/business-finance.md §9.6.
 */
export const businessAdKeywordDays = pgTable(
  "business_ad_keyword_days",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    businessCampaignId: uuid("business_campaign_id")
      .notNull()
      .references(() => businessCampaigns.id, { onDelete: "cascade" }),
    /** A report day of the account's time zone (the kit asks Apple for UTC days). */
    day: date("day", { mode: "string" }).notNull(),
    /** ISO 3166-1 alpha-2, or null for Apple's unknown country. */
    country: text("country"),
    adGroupExternalId: text("ad_group_external_id").notNull(),
    adGroupName: text("ad_group_name"),
    keywordExternalId: text("keyword_external_id").notNull(),
    keyword: text("keyword").notNull(),
    /** Apple's match type (`EXACT`, `BROAD`), as sent. */
    matchType: text("match_type"),
    spendCents: numeric("spend_cents", { precision: 24, scale: 7 }).notNull(),
    currency: text("currency").notNull(),
    impressions: integer("impressions"),
    taps: integer("taps").notNull().default(0),
    /** Apple's total installs (tap + view installs). */
    installs: integer("installs").notNull().default(0),
    tapInstalls: integer("tap_installs"),
    /** `src:<sourceId>:k:<day>:<keyword id>:<country or ->`, unique per company. */
    dedupeKey: text("dedupe_key").notNull(),
    batchKey: text("batch_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyDedupeUq: uniqueIndex("business_ad_keyword_days_company_dedupe_uq").on(table.companyId, table.dedupeKey),
    companyCampaignDayIdx: index("business_ad_keyword_days_company_campaign_day_idx").on(
      table.companyId,
      table.businessCampaignId,
      table.day,
    ),
    companySourceDayIdx: index("business_ad_keyword_days_company_source_day_idx").on(table.companyId, table.sourceId, table.day),
    countryCheck: check("business_ad_keyword_days_country_check", sql`${table.country} is null or ${table.country} ~ '^[A-Z]{2}$'`),
    countsCheck: check(
      "business_ad_keyword_days_counts_check",
      sql`${table.taps} >= 0 and ${table.installs} >= 0 and (${table.impressions} is null or ${table.impressions} >= 0) and (${table.tapInstalls} is null or ${table.tapInstalls} >= 0)`,
    ),
    spendCheck: check("business_ad_keyword_days_spend_check", sql`${table.spendCents} >= 0`),
    currencyCheck: check("business_ad_keyword_days_currency_check", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    namesCheck: check(
      "business_ad_keyword_days_names_check",
      sql`char_length(${table.adGroupExternalId}) between 1 and 100 and char_length(${table.keywordExternalId}) between 1 and 100 and char_length(${table.keyword}) between 1 and 200 and (${table.adGroupName} is null or char_length(${table.adGroupName}) between 1 and 200) and (${table.matchType} is null or char_length(${table.matchType}) between 1 and 20)`,
    ),
  }),
);
