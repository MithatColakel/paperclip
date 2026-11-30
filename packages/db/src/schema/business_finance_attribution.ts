import { pgTable, uuid, text, timestamp, integer, numeric, date, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { companies } from "./companies.js";
import { projects } from "./projects.js";
import { businessDataSources } from "./business_finance.js";

/**
 * Fork (finance) AppsFlyer (2026-11-30): what AppsFlyer counted per UTC day, agency, media source and campaign of one
 * app (one source per app). Not money: nothing here reaches the ledger, the P&L, Bütçe or Getiri; the cost is the app
 * currency's informational figure (Apple Ads spend stays the device source's). Only the batch writer writes it
 * (`ingest-attribution.ts`), authoritative for its window like the other source rows. In its own file because
 * `business_finance.ts` is near 1,000 lines. doc/business-finance.md §8.9
 */
export const businessAttributionDays = pgTable(
  "business_attribution_days",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    /** The source's product (the app). */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** A UTC day (AppsFlyer's report days). */
    day: date("day", { mode: "string" }).notNull(),
    /** AppsFlyer's media source (`pid`), agency (`af_prt`, null for none) and campaign (`c`, null for none). */
    mediaSource: text("media_source").notNull(),
    agency: text("agency"),
    campaign: text("campaign"),
    /** `apple_ads`, `meta`, `google_ads`, `tiktok` or `other` (BUSINESS_ATTRIBUTION_CHANNELS); null = organic. */
    channel: text("channel"),
    installs: integer("installs").notNull().default(0),
    clicks: integer("clicks").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    /** Cents in `currency` (the app's); null when AppsFlyer sent no cost (`N/A`). */
    costCents: numeric("cost_cents", { precision: 24, scale: 7 }),
    currency: text("currency").notNull(),
    /** `src:<sourceId>:a:<day>:<hash of agency, media source and campaign>`, unique per company (doc §6.6.5). */
    dedupeKey: text("dedupe_key").notNull(),
    batchKey: text("batch_key"),
    revision: integer("revision").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyDedupeUq: uniqueIndex("business_attribution_days_company_dedupe_uq").on(table.companyId, table.dedupeKey),
    companySourceDayIdx: index("business_attribution_days_company_source_day_idx").on(table.companyId, table.sourceId, table.day),
    channelCheck: check(
      "business_attribution_days_channel_check",
      sql`${table.channel} is null or ${table.channel} in ('apple_ads','meta','google_ads','tiktok','other')`,
    ),
    countsCheck: check(
      "business_attribution_days_counts_check",
      sql`${table.installs} >= 0 and ${table.clicks} >= 0 and ${table.impressions} >= 0`,
    ),
    costCheck: check("business_attribution_days_cost_check", sql`${table.costCents} is null or ${table.costCents} >= 0`),
    currencyCheck: check("business_attribution_days_currency_check", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    namesCheck: check(
      "business_attribution_days_names_check",
      sql`char_length(${table.mediaSource}) between 1 and 200 and (${table.agency} is null or char_length(${table.agency}) between 1 and 200) and (${table.campaign} is null or char_length(${table.campaign}) between 1 and 300)`,
    ),
    revisionCheck: check("business_attribution_days_revision_check", sql`${table.revision} >= 1`),
  }),
);
