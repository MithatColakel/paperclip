import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  boolean,
  numeric,
  date,
  jsonb,
  index,
  uniqueIndex,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { companies } from "./companies.js";
import { agents } from "./agents.js";
import { projects } from "./projects.js";
import { issues } from "./issues.js";
import { issueThreadInteractions } from "./issue_thread_interactions.js";
import { assets } from "./assets.js";
import { companySecrets } from "./company_secrets.js";
import { environments } from "./environments.js";
import { aiAccountHosts } from "./ai_account_hosts.js";
import { departments } from "./departments.js";
import { roadmapItems } from "./roadmap.js";

// Fork (finance): the Finans module's tables, in the order of doc/business-finance.md
// §2.3.1–§2.3.13 (the design; deviations are commented where they are made).
// - company_id on every table, cascading with the company; optional links are plain
//   single-column foreign keys with ON DELETE SET NULL plus a company check in the
//   service (a composite key with SET NULL would also null company_id, doc §2.2).
// - Referential actions run in no fixed order across tables, so a CHECK that reads a
//   SET NULL column accepts null: "exactly one" is num_nonnulls(...) <= 1 here.
// - Money: numeric(24,7) cents in string mode (packages/shared/src/money.ts); rates
//   numeric(24,12); ratios numeric(12,4). Enumeration CHECKs list the constants of
//   packages/shared/src/business-finance/constants.ts and device.ts (behind the
//   business-finance.ts barrel; doc §2.4): change both, with a migration.

/** Fork (finance): one row per company: the module switch and its settings. doc/business-finance.md §2.3.1 */
export const businessFinanceSettings = pgTable(
  "business_finance_settings",
  {
    companyId: uuid("company_id").primaryKey().references(() => companies.id, { onDelete: "cascade" }),
    /** When the owner switched the module on; null = off. */
    enabledAt: timestamp("enabled_at", { withTimezone: true }),
    enabledByUserId: text("enabled_by_user_id"),
    /** USD and Istanbul time (plan §11 item 4); the time zone is validated with Intl on write. */
    reportingCurrency: text("reporting_currency").notNull().default("USD"),
    timeZone: text("time_zone").notNull().default("Europe/Istanbul"),
    /** `net` ("elinize geçen") or `gross` ("brüt satış"). */
    incomeBasis: text("income_basis").notNull().default("net"),
    /** Count `salaries` and `fixed_other` rows in the P&L (plan §11 item 1). */
    includeSalaries: boolean("include_salaries").notNull().default(false),
    includeFixedCosts: boolean("include_fixed_costs").notNull().default(false),
    /** Verdict rule (plan §11 item 3): "Erken" below early_age_days or early_spend_min_cents (200 $). */
    verdictDays: integer("verdict_days").notNull().default(60),
    verdictProfitableMin: numeric("verdict_profitable_min", { precision: 12, scale: 4 }).notNull().default("1.0000"),
    verdictBorderlineMin: numeric("verdict_borderline_min", { precision: 12, scale: 4 }).notNull().default("0.8000"),
    earlyAgeDays: integer("early_age_days").notNull().default(30),
    earlySpendMinCents: numeric("early_spend_min_cents", { precision: 24, scale: 7 })
      .notNull()
      .default("20000.0000000"),
    budgetWarnPercent: integer("budget_warn_percent").notNull().default(80),
    budgetWarnEnabled: boolean("budget_warn_enabled").notNull().default(true),
    overrunCardsEnabled: boolean("overrun_cards_enabled").notNull().default(true),
    /** Late sources in the attention list; the "Gecikti" status itself never switches off. */
    lateSourceWarningEnabled: boolean("late_source_warning_enabled").notNull().default(true),
    stopCardSuggestionsEnabled: boolean("stop_card_suggestions_enabled").notNull().default(true),
    /**
     * Fork (finance) plan 2026-12-04 Faz 2 (K2, K8; doc §4.12): the 1-year return a campaign should reach (1.30: every 1 $
     * brings 1.30 $), and the break-even probabilities that keep (70 %) or stop (30 %) a campaign.
     */
    forecastTargetRatio: numeric("forecast_target_ratio", { precision: 12, scale: 4 }).notNull().default("1.3000"),
    forecastKeepPercent: integer("forecast_keep_percent").notNull().default(70),
    forecastStopPercent: integer("forecast_stop_percent").notNull().default(30),
    /** Authorized agents (doc §5.1): same-company agent ids, validated on write. */
    agentReaderIds: jsonb("agent_reader_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /**
     * Fork (finance campaign chat, owner 2026-12-03): the agent people talk to about an ad campaign ("Kampanya
     * sorumlusu"); null = the lead agent of the room that decides `marketing`. It reads Finance as an authorized agent.
     */
    campaignAgentId: uuid("campaign_agent_id").references(() => agents.id, { onDelete: "set null" }),
    /** When the owner saved the return target in Kurulum step 4. */
    targetConfirmedAt: timestamp("target_confirmed_at", { withTimezone: true }),
    /** Phase 3 cash view; absent keys use the defaults 34, 2 and 21. */
    cashSettings: jsonb("cash_settings")
      .$type<{ storePayoutLagDays?: number; inAppAdsPayoutMonthsLater?: number; inAppAdsPayoutDay?: number }>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Phase 3: the last bank balance the owner typed (USD cents), its day and who typed it. */
    cashBalanceCents: numeric("cash_balance_cents", { precision: 24, scale: 7 }),
    cashBalanceDay: date("cash_balance_day", { mode: "string" }),
    cashBalanceEnteredByUserId: text("cash_balance_entered_by_user_id"),
    /** The device kit the owner expects (Ayarlar); a setup report that differs is a warning, never a block. */
    deviceKitVersion: text("device_kit_version"),
    deviceKitSha256: text("device_kit_sha256"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    reportingCurrencyCheck: check(
      "business_finance_settings_reporting_currency_check",
      sql`${table.reportingCurrency} = 'USD'`,
    ),
    incomeBasisCheck: check(
      "business_finance_settings_income_basis_check",
      sql`${table.incomeBasis} in ('net','gross')`,
    ),
    verdictDaysCheck: check("business_finance_settings_verdict_days_check", sql`${table.verdictDays} in (30,45,60)`),
    thresholdsCheck: check(
      "business_finance_settings_thresholds_check",
      sql`${table.verdictBorderlineMin} > 0 and ${table.verdictBorderlineMin} < ${table.verdictProfitableMin}`,
    ),
    earlyAgeDaysCheck: check(
      "business_finance_settings_early_age_days_check",
      sql`${table.earlyAgeDays} between 1 and 365`,
    ),
    earlySpendCheck: check("business_finance_settings_early_spend_check", sql`${table.earlySpendMinCents} >= 0`),
    forecastCheck: check(
      "business_finance_settings_forecast_check",
      sql`${table.forecastTargetRatio} >= 1 and ${table.forecastTargetRatio} <= 10 and ${table.forecastStopPercent} >= 1 and ${table.forecastStopPercent} < ${table.forecastKeepPercent} and ${table.forecastKeepPercent} <= 99`,
    ),
    budgetWarnPercentCheck: check(
      "business_finance_settings_budget_warn_percent_check",
      sql`${table.budgetWarnPercent} between 1 and 100`,
    ),
    deviceKitCheck: check(
      "business_finance_settings_device_kit_check",
      sql`(${table.deviceKitVersion} is null or char_length(${table.deviceKitVersion}) between 1 and 40) and (${table.deviceKitSha256} is null or ${table.deviceKitSha256} ~ '^[0-9a-f]{64}$')`,
    ),
  }),
);

/** Fork (finance): a marketing area (channel × product) with a monthly budget. doc/business-finance.md §2.3.2 */
export const businessAreas = pgTable(
  "business_areas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /** Slug, unique per company ("apple-ads-urun-a"); never reused after archive. */
    key: text("key").notNull(),
    name: text("name").notNull(),
    channel: text("channel").notNull(),
    /** The product; null = shared by every product ("İki ürün"). */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** Room whose deciders make in-budget decisions here; null = the room that decides `marketing`. */
    departmentId: uuid("department_id").references(() => departments.id, { onDelete: "set null" }),
    /** No database default: the service sets it from the channel. */
    returnMeasure: text("return_measure").notNull(),
    /** Per-area profitable minimum; null = the settings value. */
    returnTargetRatio: numeric("return_target_ratio", { precision: 12, scale: 4 }),
    /** A draft becomes `active` when its first budget is approved. */
    status: text("status").notNull().default("draft"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdByUserId: text("created_by_user_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyKeyUq: uniqueIndex("business_areas_company_key_uq").on(table.companyId, table.key),
    companyStatusIdx: index("business_areas_company_status_idx").on(table.companyId, table.status),
    channelCheck: check(
      "business_areas_channel_check",
      sql`${table.channel} in ('apple_ads','meta','google_ads','tiktok','creative','store_page','content','other')`,
    ),
    statusCheck: check("business_areas_status_check", sql`${table.status} in ('draft','active','archived')`),
    returnMeasureCheck: check(
      "business_areas_return_measure_check",
      sql`${table.returnMeasure} in ('campaign','total_method','not_measured')`,
    ),
    returnTargetRatioCheck: check(
      "business_areas_return_target_ratio_check",
      sql`${table.returnTargetRatio} is null or ${table.returnTargetRatio} > 0`,
    ),
    archivedCheck: check(
      "business_areas_archived_check",
      sql`(${table.status} = 'archived') = (${table.archivedAt} is not null)`,
    ),
  }),
);

/**
 * Fork (finance): an area's monthly budget or a Paperclip campaign's own budget (phase 2).
 * Approving one supersedes the previous approved budget of the same subject (and month) in
 * the same transaction, so the partial unique indexes hold. doc/business-finance.md §2.3.3
 */
export const businessBudgets = pgTable(
  "business_budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /** The subject: an area or a `kind = 'campaign'` roadmap item. The service sets exactly one. */
    areaId: uuid("area_id").references(() => businessAreas.id, { onDelete: "set null" }),
    roadmapItemId: uuid("roadmap_item_id").references(() => roadmapItems.id, { onDelete: "set null" }),
    /** Month of an area budget; null for a campaign budget (one budget for the whole campaign). */
    month: text("month"),
    /** Planned amount in USD cents. */
    amountCents: numeric("amount_cents", { precision: 24, scale: 7 }).notNull(),
    status: text("status").notNull().default("draft"),
    /** "Neden": the requester's words (at most 1,000 characters, checked by the service). */
    reason: text("reason"),
    /** Expected result (plan §5.10); only the first two fields are evaluated (doc §4.8). */
    expected: jsonb("expected")
      .$type<{ newSubscribersPerMonth?: number; ratio60Min?: string; notes?: string[] }>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Frozen at request time: { campaignIds, campaigns, monthStatus } (doc §2.3.3). */
    evidence: jsonb("evidence").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** System estimate at request time (doc §4.10); null when it cannot be computed. */
    expectedEffect: jsonb("expected_effect").$type<{
      increaseCents: string;
      revenue60Cents: string;
      ratioUsed: string;
      basis: string[];
    } | null>(),
    /** Campaign budgets: the campaign's own target, shown next to its result (informational). */
    targetRatio: numeric("target_ratio", { precision: 12, scale: 4 }),
    /** The budget this one replaces or follows. */
    previousBudgetId: uuid("previous_budget_id").references((): AnyPgColumn => businessBudgets.id, {
      onDelete: "set null",
    }),
    /** Agent that wrote the draft ("Ajan taslağı"). */
    draftedByAgentId: uuid("drafted_by_agent_id").references(() => agents.id, { onDelete: "set null" }),
    draftedByUserId: text("drafted_by_user_id"),
    requestedByUserId: text("requested_by_user_id"),
    requestedAt: timestamp("requested_at", { withTimezone: true }),
    /** Owner who approved, rejected or set it; the note of a "change it" answer. */
    decidedByUserId: text("decided_by_user_id"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionNote: text("decision_note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // NULLs are distinct: campaign budgets (area_id and month null) never meet in the area
    // indexes, area budgets (roadmap_item_id null) never in the campaign ones.
    areaMonthApprovedUq: uniqueIndex("business_budgets_area_month_approved_uq")
      .on(table.companyId, table.areaId, table.month)
      .where(sql`${table.status} = 'approved'`),
    areaMonthRequestedUq: uniqueIndex("business_budgets_area_month_requested_uq")
      .on(table.companyId, table.areaId, table.month)
      .where(sql`${table.status} = 'requested'`),
    areaMonthDraftUq: uniqueIndex("business_budgets_area_month_draft_uq")
      .on(table.companyId, table.areaId, table.month)
      .where(sql`${table.status} = 'draft'`),
    campaignApprovedUq: uniqueIndex("business_budgets_campaign_approved_uq")
      .on(table.companyId, table.roadmapItemId)
      .where(sql`${table.status} = 'approved'`),
    campaignRequestedUq: uniqueIndex("business_budgets_campaign_requested_uq")
      .on(table.companyId, table.roadmapItemId)
      .where(sql`${table.status} = 'requested'`),
    companyMonthIdx: index("business_budgets_company_month_idx").on(table.companyId, table.month),
    statusCheck: check(
      "business_budgets_status_check",
      sql`${table.status} in ('draft','requested','approved','rejected','superseded')`,
    ),
    // At most one subject (exactly one is the service's rule, doc §2.2). With both set the two
    // month checks below already fail; this check states the rule on its own.
    subjectCheck: check(
      "business_budgets_subject_check",
      sql`num_nonnulls(${table.areaId}, ${table.roadmapItemId}) <= 1`,
    ),
    monthCheck: check(
      "business_budgets_month_check",
      sql`${table.month} is null or ${table.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    campaignMonthCheck: check(
      "business_budgets_campaign_month_check",
      sql`${table.roadmapItemId} is null or ${table.month} is null`,
    ),
    areaMonthCheck: check(
      "business_budgets_area_month_check",
      sql`${table.areaId} is null or ${table.month} is not null`,
    ),
    amountCheck: check("business_budgets_amount_check", sql`${table.amountCents} >= 0`),
    targetRatioCheck: check(
      "business_budgets_target_ratio_check",
      sql`${table.targetRatio} is null or ${table.targetRatio} > 0`,
    ),
  }),
);

/**
 * Fork (finance): an external ad campaign reported by a source, or (phase 2) an Adapty
 * placement, paywall or flow mapped to a Paperclip campaign. A campaign exists only
 * through its source and is deleted with it. doc/business-finance.md §2.3.4
 */
export const businessCampaigns = pgTable(
  "business_campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => businessDataSources.id, { onDelete: "cascade" }),
    /** `ad_campaign` (reported by an ad channel) or `adapty_screen` (phase 2). */
    kind: text("kind").notNull().default("ad_campaign"),
    /** The channel's campaign id, or the Adapty screen id (with its filter key in screen_filter). */
    externalId: text("external_id").notNull(),
    screenFilter: text("screen_filter"),
    /** Latest name from the source, or the label typed for a screen. */
    name: text("name").notNull(),
    /** `apple_ads`, … (BUSINESS_AREA_CHANNELS) or `adapty` for screens; doc §2.3.4 gives it no CHECK. */
    channel: text("channel").notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** Mapped marketing area; null = the default area resolved at write time (doc §6.6.6). */
    areaId: uuid("area_id").references(() => businessAreas.id, { onDelete: "set null" }),
    roadmapItemId: uuid("roadmap_item_id").references(() => roadmapItems.id, { onDelete: "set null" }),
    /** "Dikkat" mark: collects people who search the app's name. Set by marketing deciders. */
    brandSearch: boolean("brand_search").notNull().default(false),
    /** Adapty's `attribution_campaign` value; null = external_id. To confirm with VPN-1294. */
    attributionKey: text("attribution_key"),
    /** ISO countries seen in this campaign's rows. */
    countries: jsonb("countries").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    providerStatus: text("provider_status"),
    /**
     * First and last day with a row. Deviation from doc §2.3.4, which has both NOT NULL: a
     * phase 2 `adapty_screen` row is created by a person (PUT /roadmap-items/:id/money-settings)
     * before any data exists, so they are nullable and business_campaigns_seen_days_check keeps
     * them required on every `ad_campaign` row.
     */
    firstSeenDay: date("first_seen_day", { mode: "string" }),
    lastSeenDay: date("last_seen_day", { mode: "string" }),
    mappedByUserId: text("mapped_by_user_id"),
    mappedAt: timestamp("mapped_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companySourceExternalUq: uniqueIndex("business_campaigns_company_source_external_uq").on(
      table.companyId,
      table.sourceId,
      table.externalId,
    ),
    companyAreaIdx: index("business_campaigns_company_area_idx").on(table.companyId, table.areaId),
    companyRoadmapIdx: index("business_campaigns_company_roadmap_idx").on(table.companyId, table.roadmapItemId),
    kindCheck: check("business_campaigns_kind_check", sql`${table.kind} in ('ad_campaign','adapty_screen')`),
    externalIdCheck: check(
      "business_campaigns_external_id_check",
      sql`${table.externalId} ~ '^[A-Za-z0-9._:-]{1,64}$'`,
    ),
    screenFilterCheck: check(
      "business_campaigns_screen_filter_check",
      sql`((${table.kind} = 'adapty_screen') = (${table.screenFilter} is not null)) and (${table.screenFilter} is null or ${table.screenFilter} in ('placement_id','paywall_id','flow_id'))`,
    ),
    seenDaysCheck: check(
      "business_campaigns_seen_days_check",
      sql`${table.kind} = 'adapty_screen' or (${table.firstSeenDay} is not null and ${table.lastSeenDay} is not null)`,
    ),
  }),
);

/**
 * Fork (finance): the money ledger. Rows are never deleted: a re-sent value updates a row
 * in place (revision and history); a person voids a row and may add a replacement.
 * doc/business-finance.md §2.3.5
 */
export const businessLedgerEntries = pgTable(
  "business_ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /** The day the money belongs to (finance time zone; Apple rows: the Apple account's day, doc §3.4). */
    day: date("day", { mode: "string" }).notNull(),
    direction: text("direction").notNull(),
    /** BUSINESS_LEDGER_CATEGORIES key; must belong to the direction. */
    category: text("category").notNull(),
    entryKind: text("entry_kind").notNull(),
    /** Marketing area (marketing categories only). */
    areaId: uuid("area_id").references(() => businessAreas.id, { onDelete: "set null" }),
    /** Product; null = shared ("Ortak"). */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** Paperclip campaign this money belongs to; ad campaign (Apple rows). */
    roadmapItemId: uuid("roadmap_item_id").references(() => roadmapItems.id, { onDelete: "set null" }),
    businessCampaignId: uuid("business_campaign_id").references(() => businessCampaigns.id, { onDelete: "set null" }),
    country: text("country"),
    /** Subscription income categories only. */
    subscriptionKind: text("subscription_kind"),
    acquisition: text("acquisition"),
    /** Source that wrote it; null for manual rows. */
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    /**
     * Original currency, in hundredths of its major unit (doc §3.1). store_tax, refunds and
     * store_commission are stored negative, other categories positive; adjustments are signed.
     */
    amountCents: numeric("amount_cents", { precision: 24, scale: 7 }).notNull(),
    currency: text("currency").notNull(),
    /** USD per one unit of `currency` (1 for USD), the day of that rate, and whether it was the last known one. */
    fxRate: numeric("fx_rate", { precision: 24, scale: 12 }).notNull(),
    fxRateDay: date("fx_rate_day", { mode: "string" }),
    fxEstimated: boolean("fx_estimated").notNull().default(false),
    /** Amount in USD cents; every report sums this column. */
    usdCents: numeric("usd_cents", { precision: 24, scale: 7 }).notNull(),
    /** "Kesin" (`final`) only after an invoice, a store report or the month close (doc §1.3 H7). */
    certainty: text("certainty").notNull().default("estimated"),
    /** Server-built repeat key, unique per company (doc §6.6.5). */
    dedupeKey: text("dedupe_key").notNull(),
    writerKind: text("writer_kind").notNull(),
    enteredByUserId: text("entered_by_user_id"),
    /** Device key that wrote the row (forensics after a suspected leak). */
    sourceKeyId: uuid("source_key_id").references(() => businessSourceKeys.id, { onDelete: "set null" }),
    /** Ingest batch that last wrote the row. */
    batchKey: text("batch_key"),
    /** "Kimden" (at most 120 characters) and the description (at most 1,000); checked by the service. */
    vendor: text("vendor"),
    note: text("note"),
    /** Invoice file (doc §6.3.2). */
    attachmentAssetId: uuid("attachment_asset_id").references(() => assets.id, { onDelete: "set null" }),
    /** "Her ay tekrarlansın" (doc §4.1.3); recurring_key "<category>:<vendor slug>" links the months. */
    recurring: boolean("recurring").notNull().default(false),
    recurringKey: text("recurring_key"),
    /** Number of values this row has had, and the previous ones (newest last, at most 20). */
    revision: integer("revision").notNull().default(1),
    revisionHistory: jsonb("revision_history")
      .$type<Array<{ at: string; amountCents: string; usdCents: string; batchKey: string | null }>>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    firstReceivedAt: timestamp("first_received_at", { withTimezone: true }).notNull().defaultNow(),
    /** The voided row this manual correction replaces. */
    replacesEntryId: uuid("replaces_entry_id").references((): AnyPgColumn => businessLedgerEntries.id, {
      onDelete: "set null",
    }),
    /** A voided row stays visible and counts nowhere; only the owner voids (reason at most 500 characters). */
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedByUserId: text("voided_by_user_id"),
    voidReason: text("void_reason"),
    /** Month a close or prior-period adjustment corrects (phase 3). */
    adjustsMonth: text("adjusts_month"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyDedupeUq: uniqueIndex("business_ledger_entries_company_dedupe_uq").on(table.companyId, table.dedupeKey),
    companyDayIdx: index("business_ledger_entries_company_day_idx").on(table.companyId, table.day),
    companyAreaDayIdx: index("business_ledger_entries_company_area_day_idx").on(
      table.companyId,
      table.areaId,
      table.day,
    ),
    companyRoadmapIdx: index("business_ledger_entries_company_roadmap_idx").on(table.companyId, table.roadmapItemId),
    companyCampaignDayIdx: index("business_ledger_entries_company_campaign_day_idx").on(
      table.companyId,
      table.businessCampaignId,
      table.day,
    ),
    companySourceDayIdx: index("business_ledger_entries_company_source_day_idx").on(
      table.companyId,
      table.sourceId,
      table.day,
    ),
    companyRecurringIdx: index("business_ledger_entries_company_recurring_idx")
      .on(table.companyId, table.recurringKey)
      .where(sql`${table.recurringKey} is not null and ${table.voidedAt} is null`),
    directionCheck: check("business_ledger_entries_direction_check", sql`${table.direction} in ('income','expense')`),
    entryKindCheck: check(
      "business_ledger_entries_entry_kind_check",
      sql`${table.entryKind} in ('source','manual','replacement','close_adjustment','prior_period_adjustment')`,
    ),
    certaintyCheck: check("business_ledger_entries_certainty_check", sql`${table.certainty} in ('estimated','final')`),
    writerKindCheck: check(
      "business_ledger_entries_writer_kind_check",
      sql`${table.writerKind} in ('user','device','pull','system')`,
    ),
    acquisitionCheck: check(
      "business_ledger_entries_acquisition_check",
      sql`${table.acquisition} is null or ${table.acquisition} in ('ad','organic','unknown')`,
    ),
    subscriptionKindCheck: check(
      "business_ledger_entries_subscription_kind_check",
      sql`${table.subscriptionKind} is null or ${table.subscriptionKind} in ('new','renewal')`,
    ),
    categoryCheck: check(
      "business_ledger_entries_category_check",
      sql`(${table.direction} = 'income' and ${table.category} in ('customers_paid','store_tax','refunds','store_commission','in_app_ads','other_income')) or (${table.direction} = 'expense' and ${table.category} in ('ad_spend','creative','store_page','content','servers','tools','subscriptions','salaries','fixed_other','other_expense'))`,
    ),
    signCheck: check(
      "business_ledger_entries_sign_check",
      sql`${table.entryKind} in ('close_adjustment','prior_period_adjustment') or (${table.category} in ('store_tax','refunds','store_commission') and ${table.amountCents} <= 0 and ${table.usdCents} <= 0) or (${table.category} not in ('store_tax','refunds','store_commission') and ${table.amountCents} >= 0 and ${table.usdCents} >= 0)`,
    ),
    subscriptionFieldsCheck: check(
      "business_ledger_entries_subscription_fields_check",
      sql`(${table.subscriptionKind} is null and ${table.acquisition} is null) or ${table.category} in ('customers_paid','store_tax','refunds','store_commission')`,
    ),
    areaCheck: check(
      "business_ledger_entries_area_check",
      sql`${table.areaId} is null or ${table.category} in ('ad_spend','creative','store_page','content')`,
    ),
    currencyCheck: check("business_ledger_entries_currency_check", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    usdRateCheck: check(
      "business_ledger_entries_usd_rate_check",
      sql`${table.currency} <> 'USD' or ${table.fxRate} = 1`,
    ),
    fxRateCheck: check("business_ledger_entries_fx_rate_check", sql`${table.fxRate} > 0`),
    countryCheck: check(
      "business_ledger_entries_country_check",
      sql`${table.country} is null or ${table.country} ~ '^[A-Z]{2}$'`,
    ),
    adjustsMonthCheck: check(
      "business_ledger_entries_adjusts_month_check",
      sql`${table.adjustsMonth} is null or ${table.adjustsMonth} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    voidCheck: check(
      "business_ledger_entries_void_check",
      sql`(${table.voidedAt} is null) = (${table.voidedByUserId} is null)`,
    ),
    revisionCheck: check("business_ledger_entries_revision_check", sql`${table.revision} >= 1`),
  }),
);

/**
 * Fork (finance): daily numbers that are not ledger money (installs, trials, subscribers,
 * ad taps, screen revenue); never summed into the P&L. doc/business-finance.md §2.3.6
 */
export const businessMeasures = pgTable(
  "business_measures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /** Day (purchase-date metrics) or install day (`*_by_install` metrics). */
    day: date("day", { mode: "string" }).notNull(),
    metric: text("metric").notNull(),
    unit: text("unit").notNull(),
    /** A whole count or USD cents, as the metric's unit says. */
    value: numeric("value", { precision: 24, scale: 7 }).notNull(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    businessCampaignId: uuid("business_campaign_id").references(() => businessCampaigns.id, { onDelete: "set null" }),
    country: text("country"),
    acquisition: text("acquisition"),
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    /** Server-built repeat key, unique per company (doc §6.6.5). */
    dedupeKey: text("dedupe_key").notNull(),
    sourceKeyId: uuid("source_key_id").references(() => businessSourceKeys.id, { onDelete: "set null" }),
    batchKey: text("batch_key"),
    revision: integer("revision").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyDedupeUq: uniqueIndex("business_measures_company_dedupe_uq").on(table.companyId, table.dedupeKey),
    companyMetricDayIdx: index("business_measures_company_metric_day_idx").on(table.companyId, table.metric, table.day),
    companyCampaignDayIdx: index("business_measures_company_campaign_day_idx").on(table.companyId, table.businessCampaignId, table.day),
    metricCheck: check(
      "business_measures_metric_check",
      sql`${table.metric} in ('ad_impressions','ad_taps','ad_installs','ad_tap_installs','installs','trials_started','new_paid_subscribers','active_paid_subscribers','expired_subscribers','refund_count','trials_started_by_install','new_paid_by_install','screen_revenue_net','screen_revenue_gross','trial_billing_exits_by_install','trial_grace_exits_by_install')`,
    ),
    unitCheck: check("business_measures_unit_check", sql`${table.unit} in ('count','usd_cents')`),
    valueCheck: check("business_measures_value_check", sql`${table.value} >= 0`),
    countryCheck: check(
      "business_measures_country_check",
      sql`${table.country} is null or ${table.country} ~ '^[A-Z]{2}$'`,
    ),
    acquisitionCheck: check(
      "business_measures_acquisition_check",
      sql`${table.acquisition} is null or ${table.acquisition} in ('ad','organic','unknown')`,
    ),
    unitMetricCheck: check(
      "business_measures_unit_metric_check",
      sql`(${table.metric} in ('screen_revenue_net','screen_revenue_gross')) = (${table.unit} = 'usd_cents')`,
    ),
  }),
);

/** Fork (finance): install-day cohort revenue to each age, from Adapty (phase 2). doc/business-finance.md §2.3.7 */
export const businessCohortReturns = pgTable(
  "business_cohort_returns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    scope: text("scope").notNull(),
    /** Scope `campaign`; a row whose campaign was deleted keeps a null id (doc §2.2). */
    businessCampaignId: uuid("business_campaign_id").references(() => businessCampaigns.id, { onDelete: "set null" }),
    /** Users installed that day (Adapty-Tz day), measured at age_days. */
    installDay: date("install_day", { mode: "string" }).notNull(),
    ageDays: integer("age_days").notNull(),
    /** Revenue to that age in USD cents: customers paid, after store commission, after commission and taxes. */
    grossCents: numeric("gross_cents", { precision: 24, scale: 7 }).notNull(),
    proceedsCents: numeric("proceeds_cents", { precision: 24, scale: 7 }).notNull(),
    netCents: numeric("net_cents", { precision: 24, scale: 7 }).notNull(),
    /** Paying subscribers of the cohort at that age, and the cohort size. */
    paidSubscribers: integer("paid_subscribers"),
    installs: integer("installs"),
    /** Last pull that wrote it. */
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    revision: integer("revision").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyDedupeUq: uniqueIndex("business_cohort_returns_company_dedupe_uq").on(table.companyId, table.dedupeKey),
    companyCampaignInstallIdx: index("business_cohort_returns_company_campaign_install_idx").on(table.companyId, table.businessCampaignId, table.installDay),
    scopeCheck: check(
      "business_cohort_returns_scope_check",
      sql`${table.scope} in ('campaign','organic','all') and (${table.scope} = 'campaign' or ${table.businessCampaignId} is null)`,
    ),
    ageCheck: check("business_cohort_returns_age_check", sql`${table.ageDays} in (7,14,21,30,45,60,120,180,270,365)`),
    amountsCheck: check(
      "business_cohort_returns_amounts_check",
      sql`${table.grossCents} >= 0 and ${table.proceedsCents} >= 0 and ${table.netCents} >= 0`,
    ),
  }),
);

/**
 * Fork (finance): where numbers come from (an Adapty pull, an app's device push, manual
 * entry or Paperclip's own cost records), with the server pull's durable schedule (doc §8.2).
 * doc/business-finance.md §2.3.8
 */
export const businessDataSources = pgTable(
  "business_data_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    /** Slug, unique per company ("adapty-urun-a"), and the display name ("Adapty · Örnek uygulama A"). */
    key: text("key").notNull(),
    name: text("name").notNull(),
    mode: text("mode").notNull(),
    /** BUSINESS_SOURCE_SERVICES key; fixes `mode` and what the source may write. */
    service: text("service").notNull(),
    /** Product (Adapty and Apple sources are per app). */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** Stored state; "Gecikti" and "Süresi doluyor" are computed (doc §7.2). */
    connectionStatus: text("connection_status").notNull().default("not_connected"),
    /** Last error or check code, and its mapped message (never a key, header or payload). */
    statusCode: text("status_code"),
    lastError: text("last_error"),
    /** Server pull: the designated company secret and its origin (`created` by finance or `selected`, doc §7.3). */
    secretId: uuid("secret_id").references(() => companySecrets.id, { onDelete: "set null" }),
    secretOrigin: text("secret_origin"),
    /** Last passing "Dene" since the key was saved; activation requires it. */
    lastTestOkAt: timestamp("last_test_ok_at", { withTimezone: true }),
    /** The vault version the last passing "Dene" read; activation needs it to equal the latest version. */
    lastTestSecretVersion: integer("last_test_secret_version"),
    /** Credential expiry (typed for Adapty; reported by the device for the Apple client secret). */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    /** Hours without new data before "Gecikti". */
    lateAfterHours: integer("late_after_hours").notNull().default(36),
    /** Server pull: daily local time in the finance time zone; 04:00–10:59 never hits a DST gap. */
    pullLocalTime: text("pull_local_time").notNull().default("07:00"),
    /** Server pull deadline; null = nothing scheduled. */
    nextPullAt: timestamp("next_pull_at", { withTimezone: true }),
    /** Consecutive failed pulls. */
    failureCount: integer("failure_count").notNull().default(0),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    /** Last accepted data (pull success or device batch); drives "Gecikti". */
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    /** Newest complete day received (window end of the last accepted batch). */
    lastDataDay: date("last_data_day", { mode: "string" }),
    /** Server pull: the oldest day the owner asked for, and the oldest day pulled so far. */
    backfillFrom: date("backfill_from", { mode: "string" }),
    backfillCursor: date("backfill_cursor", { mode: "string" }),
    /** Device: re-send from this day (phase 3 "Eksik günleri iste"); cleared when a batch covers it. */
    resendFrom: date("resend_from", { mode: "string" }),
    /** Server pull lease (doc §8.3). */
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    /** Adapty mapping overrides (doc §8.8.3), validated by adaptyFieldMappingSchema. */
    fieldMapping: jsonb("field_mapping").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** Device push: the agent bound to the device, the environment it is pinned to and the device. */
    deviceAgentId: uuid("device_agent_id").references(() => agents.id, { onDelete: "set null" }),
    environmentId: uuid("environment_id").references(() => environments.id, { onDelete: "set null" }),
    deviceId: uuid("device_id").references(() => aiAccountHosts.id, { onDelete: "set null" }),
    /** Device check: number of provider accounts the key may see. */
    expectedAccountCount: integer("expected_account_count").notNull().default(1),
    /** Last accepted device check, normalized, no provider ids (doc §9.5). */
    scopeProof: jsonb("scope_proof").$type<Record<string, unknown> | null>(),
    /** Fork (finance) AppsFlyer and AdMob (doc §8.9, §8.10): the app id the owner typed; set on create, never changed. */
    providerAppId: text("provider_app_id"),
    /** Fork (finance) DigitalOcean (doc §8.11): the DigitalOcean project names the source books (1–10). */
    providerProjectNames: text("provider_project_names").array(),
    /** Fork (finance) DigitalOcean (doc §8.11): the manual recurring invoice the source replaces (`servers:<vendor slug>`). */
    replacesRecurringKey: text("replaces_recurring_key"),
    /** Locked by the first accepted batch (doc §6.6.7). */
    providerCurrency: text("provider_currency"),
    providerTimeZone: text("provider_time_zone"),
    connectedAt: timestamp("connected_at", { withTimezone: true }),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    /** Archived sources accept nothing and are hidden. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdByUserId: text("created_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyKeyUq: uniqueIndex("business_data_sources_company_key_uq").on(table.companyId, table.key),
    companyServiceProjectUq: uniqueIndex("business_data_sources_company_service_project_uq")
      .on(table.companyId, table.service, table.projectId)
      .where(sql`${table.archivedAt} is null and ${table.projectId} is not null`),
    // Fork (finance) AppsFlyer: one live source per provider app in a company.
    companyAppUq: uniqueIndex("business_data_sources_company_app_uq").on(table.companyId, table.providerAppId)
      .where(sql`${table.archivedAt} is null and ${table.providerAppId} is not null`),
    // Fork (finance) DigitalOcean (doc §8.11): one live DigitalOcean source per company (its project names split the bill).
    companyDigitaloceanUq: uniqueIndex("business_data_sources_company_digitalocean_uq").on(table.companyId)
      .where(sql`${table.service} = 'digitalocean' and ${table.archivedAt} is null`),
    nextPullIdx: index("business_data_sources_next_pull_idx").on(table.nextPullAt).where(sql`${table.mode} = 'server_pull' and ${table.nextPullAt} is not null`),
    companyModeIdx: index("business_data_sources_company_mode_idx").on(table.companyId, table.mode),
    modeCheck: check("business_data_sources_mode_check", sql`${table.mode} in ('server_pull','device_push','manual','internal')`),
    serviceCheck: check(
      "business_data_sources_service_check",
      sql`${table.service} in ('adapty','apple_ads','manual_expenses','manual_income','paperclip_costs','app_store_payouts','meta_ads','google_ads','tiktok_ads','appsflyer','admob','digitalocean')`,
    ),
    connectionStatusCheck: check("business_data_sources_connection_status_check", sql`${table.connectionStatus} in ('not_connected','setting_up','connected','error')`),
    secretOriginCheck: check("business_data_sources_secret_origin_check", sql`${table.secretOrigin} is null or ${table.secretOrigin} in ('created','selected')`),
    serviceModeCheck: check(
      "business_data_sources_service_mode_check",
      sql`(${table.service} in ('adapty','meta_ads','google_ads','tiktok_ads','appsflyer','admob','digitalocean') and ${table.mode} = 'server_pull') or (${table.service} in ('apple_ads','app_store_payouts') and ${table.mode} = 'device_push') or (${table.service} in ('manual_expenses','manual_income') and ${table.mode} = 'manual') or (${table.service} = 'paperclip_costs' and ${table.mode} = 'internal')`,
    ),
    secretModeCheck: check("business_data_sources_secret_mode_check", sql`${table.secretId} is null or ${table.mode} = 'server_pull'`),
    deviceModeCheck: check(
      "business_data_sources_device_mode_check",
      sql`(${table.deviceAgentId} is null and ${table.environmentId} is null and ${table.deviceId} is null) or ${table.mode} = 'device_push'`,
    ),
    lateAfterCheck: check("business_data_sources_late_after_check", sql`${table.lateAfterHours} between 1 and 744`),
    pullTimeCheck: check("business_data_sources_pull_time_check", sql`${table.pullLocalTime} ~ '^(0[4-9]|10):[0-5][0-9]$'`),
    expectedAccountsCheck: check("business_data_sources_expected_accounts_check", sql`${table.expectedAccountCount} between 1 and 20`),
    // Fork (finance) AppsFlyer and AdMob: an AppsFlyer source names its app (`id` + digits), an AdMob source its AdMob app
    // (`ca-app-pub-…~…`); no other source names one.
    providerAppCheck: check(
      "business_data_sources_provider_app_check",
      sql`(${table.service} in ('appsflyer','admob')) = (${table.providerAppId} is not null) and (${table.providerAppId} is null or (${table.service} = 'appsflyer' and ${table.providerAppId} ~ '^id[0-9]+$' and char_length(${table.providerAppId}) <= 32) or (${table.service} = 'admob' and ${table.providerAppId} ~ '^ca-app-pub-[0-9]{1,20}~[0-9]{1,20}$'))`,
    ),
    // Fork (finance) DigitalOcean: a DigitalOcean source names 1–10 non-empty project names; no other source names any.
    providerProjectsCheck: check(
      "business_data_sources_provider_projects_check",
      sql`(${table.service} = 'digitalocean') = (${table.providerProjectNames} is not null) and (${table.providerProjectNames} is null or (cardinality(${table.providerProjectNames}) between 1 and 10 and array_position(${table.providerProjectNames}, null) is null and not ('' = any(${table.providerProjectNames})) and char_length(array_to_string(${table.providerProjectNames}, '')) <= 1750))`,
    ),
    // Fork (finance) DigitalOcean: the replaced recurring invoice is a recurring key, on a server-pull source only.
    replacesRecurringCheck: check(
      "business_data_sources_replaces_recurring_check",
      sql`${table.replacesRecurringKey} is null or (${table.mode} = 'server_pull' and ${table.replacesRecurringKey} ~ '^[a-z_]+:[a-z0-9-]{1,80}$')`,
    ),
  }),
);

/**
 * Fork (finance): a device's public signing key (ECDSA P-256, SPKI PEM); Paperclip stores
 * only public keys, and a key writes only its own source. Its id is sent as
 * X-Paperclip-Source-Key and is not secret. doc/business-finance.md §2.3.9
 */
export const businessSourceKeys = pgTable(
  "business_source_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => businessDataSources.id, { onDelete: "cascade" }),
    /** Setup that registered it; null for a key made by rotation. */
    setupId: uuid("setup_id").references((): AnyPgColumn => businessDeviceSetups.id, { onDelete: "set null" }),
    publicKeySpki: text("public_key_spki").notNull(),
    /** sha256 hex of the DER SPKI. */
    fingerprint: text("fingerprint").notNull(),
    /** `pending` may call check only, `active` every device route. */
    state: text("state").notNull().default("pending"),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
    /** Rotation successor. */
    replacedByKeyId: uuid("replaced_by_key_id").references((): AnyPgColumn => businessSourceKeys.id, {
      onDelete: "set null",
    }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    // Instance-wide on purpose: one device key is never shared by two sources (plan §8.9 rule 4).
    fingerprintUq: uniqueIndex("business_source_keys_fingerprint_uq").on(table.fingerprint),
    sourceActiveUq: uniqueIndex("business_source_keys_source_active_uq")
      .on(table.sourceId)
      .where(sql`${table.state} = 'active'`),
    companySourceIdx: index("business_source_keys_company_source_idx").on(table.companyId, table.sourceId),
    stateCheck: check("business_source_keys_state_check", sql`${table.state} in ('pending','active','revoked')`),
    revokedReasonCheck: check(
      "business_source_keys_revoked_reason_check",
      sql`${table.revokedReason} is null or ${table.revokedReason} in ('disconnected','rotated','superseded','setup_cancelled','leak_suspected','source_archived')`,
    ),
    revokedCheck: check(
      "business_source_keys_revoked_check",
      sql`(${table.state} = 'revoked') = (${table.revokedAt} is not null)`,
    ),
    fingerprintCheck: check("business_source_keys_fingerprint_check", sql`${table.fingerprint} ~ '^[0-9a-f]{64}$'`),
  }),
);

/**
 * Fork (finance): a device setup session ("Cihazda kurulum"): the bound agent and device,
 * the fixed setup task, the reported public keys and the check result.
 * doc/business-finance.md §2.3.10
 */
export const businessDeviceSetups = pgTable(
  "business_device_setups",
  {
    /** Setup id (`growth-pull setup --setup <id>`). */
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => businessDataSources.id, { onDelete: "cascade" }),
    /** The bound agent, the environment it is pinned to and the device that environment resolves to. */
    agentId: uuid("agent_id").references(() => agents.id, { onDelete: "set null" }),
    environmentId: uuid("environment_id").references(() => environments.id, { onDelete: "set null" }),
    deviceId: uuid("device_id").references(() => aiAccountHosts.id, { onDelete: "set null" }),
    /** Project of the setup task (the product the Mac ticks, Mac Fleet admission). */
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** The fixed setup task, and the latest "Tekrar kontrol et" task (kept after it closes), if any. */
    issueId: uuid("issue_id").references(() => issues.id, { onDelete: "set null" }),
    recheckIssueId: uuid("recheck_issue_id").references(() => issues.id, { onDelete: "set null" }),
    status: text("status").notNull().default("task_queued"),
    /** Owner who pressed "Bu cihazda başlat". */
    startedByUserId: text("started_by_user_id").notNull(),
    /** Provider (Apple Ads API) public key shown in step 3, and the sha256 hex of its DER SPKI. */
    providerPublicKeyPem: text("provider_public_key_pem"),
    providerKeyFingerprint: text("provider_key_fingerprint"),
    providerKeyReused: boolean("provider_key_reused"),
    /** Device key registered by this setup. */
    deviceKeyId: uuid("device_key_id").references((): AnyPgColumn => businessSourceKeys.id, { onDelete: "set null" }),
    /** As the kit reported it. */
    kit: jsonb("kit").$type<{ name: string; version: string; sha256: string } | null>(),
    failureCode: text("failure_code"),
    /** Last check payload, normalized (doc §9.5); its code is null on a pass. */
    lastCheck: jsonb("last_check").$type<Record<string, unknown> | null>(),
    lastCheckCode: text("last_check_code"),
    lastCheckAt: timestamp("last_check_at", { withTimezone: true }),
    /** "Yaptım" pressed; check passed (key active); first accepted batch; terminal state reached. */
    providerDoneAt: timestamp("provider_done_at", { withTimezone: true }),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    connectedAt: timestamp("connected_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** created_at + 7 days, set by the service; a setup that has not activated reads `expired` past it (doc §7.4.5). */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    sourceOpenUq: uniqueIndex("business_device_setups_source_open_uq")
      .on(table.sourceId)
      .where(sql`${table.status} in ('task_queued','keys_reported','provider_done','check_failed','active')`),
    companySourceIdx: index("business_device_setups_company_source_idx").on(table.companyId, table.sourceId),
    statusCheck: check(
      "business_device_setups_status_check",
      sql`${table.status} in ('task_queued','keys_reported','provider_done','check_failed','active','connected','failed','cancelled','expired','superseded')`,
    ),
    fingerprintCheck: check(
      "business_device_setups_fingerprint_check",
      sql`${table.providerKeyFingerprint} is null or ${table.providerKeyFingerprint} ~ '^[0-9a-f]{64}$'`,
    ),
  }),
);

/**
 * Fork (finance): one row per finance decision card, linking it to the work it decides;
 * the partial unique indexes refuse a second open card for the same work.
 * doc/business-finance.md §2.3.11
 */
export const businessDecisionLinks = pgTable(
  "business_decision_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    /** The card; null only between the link insert and the card's creation (doc §10.1). */
    interactionId: uuid("interaction_id").references(() => issueThreadInteractions.id, { onDelete: "cascade" }),
    /** Host task. */
    issueId: uuid("issue_id").references(() => issues.id, { onDelete: "set null" }),
    /** budget_request: the requested budget; budget_overrun (and budget_request for display): area and month. */
    budgetId: uuid("budget_id").references(() => businessBudgets.id, { onDelete: "set null" }),
    areaId: uuid("area_id").references(() => businessAreas.id, { onDelete: "set null" }),
    /** Campaign budget requests; stop cards of Paperclip campaigns. */
    roadmapItemId: uuid("roadmap_item_id").references(() => roadmapItems.id, { onDelete: "set null" }),
    month: text("month"),
    /** campaign_stop. */
    businessCampaignId: uuid("business_campaign_id").references(() => businessCampaigns.id, { onDelete: "set null" }),
    /** connection_request: the existing source if any, the service and the product asked for. */
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    requestedService: text("requested_service"),
    requestedProjectId: uuid("requested_project_id").references(() => projects.id, { onDelete: "set null" }),
    /** Numbers frozen when the card opened, applied by the answer hook (doc §2.3.11). */
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    state: text("state").notNull().default("open"),
    /** `user` or `agent`, and the user id or agent id. */
    openedByActorType: text("opened_by_actor_type").notNull(),
    openedById: text("opened_by_id").notNull(),
    outcomeAt: timestamp("outcome_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    interactionUq: uniqueIndex("business_decision_links_interaction_uq")
      .on(table.interactionId)
      .where(sql`${table.interactionId} is not null`),
    budgetOpenUq: uniqueIndex("business_decision_links_budget_open_uq")
      .on(table.companyId, table.budgetId)
      .where(sql`${table.kind} = 'budget_request' and ${table.state} = 'open'`),
    // One overrun card per area and month (plan §9.4); an expired or cancelled one may be reopened.
    overrunUq: uniqueIndex("business_decision_links_overrun_uq")
      .on(table.companyId, table.areaId, table.month)
      .where(
        sql`${table.kind} = 'budget_overrun' and ${table.state} in ('open','approved','rejected','changes_requested')`,
      ),
    stopOpenUq: uniqueIndex("business_decision_links_stop_open_uq")
      .on(table.companyId, table.businessCampaignId)
      .where(sql`${table.kind} = 'campaign_stop' and ${table.state} = 'open'`),
    connectionOpenUq: uniqueIndex("business_decision_links_connection_open_uq")
      .on(table.companyId, table.requestedService, table.requestedProjectId)
      .where(sql`${table.kind} = 'connection_request' and ${table.state} = 'open'`),
    companyKindStateIdx: index("business_decision_links_company_kind_state_idx").on(
      table.companyId,
      table.kind,
      table.state,
    ),
    kindCheck: check(
      "business_decision_links_kind_check",
      sql`${table.kind} in ('budget_request','budget_overrun','campaign_stop','connection_request')`,
    ),
    stateCheck: check(
      "business_decision_links_state_check",
      sql`${table.state} in ('open','approved','rejected','changes_requested','expired','cancelled')`,
    ),
    monthCheck: check(
      "business_decision_links_month_check",
      sql`${table.month} is null or ${table.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`,
    ),
    openedByCheck: check(
      "business_decision_links_opened_by_check",
      sql`${table.openedByActorType} in ('user','agent')`,
    ),
  }),
);

/** Fork (finance): a daily exchange rate typed by the owner. doc/business-finance.md §2.3.12 */
export const businessFxRates = pgTable(
  "business_fx_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    /** ISO 4217, never USD (the reporting currency). */
    currency: text("currency").notNull(),
    /** USD for one unit of `currency`. */
    usdPerUnit: numeric("usd_per_unit", { precision: 24, scale: 12 }).notNull(),
    /** Only `manual`: there is no outside FX service. */
    source: text("source").notNull().default("manual"),
    enteredByUserId: text("entered_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyCurrencyDayUq: uniqueIndex("business_fx_rates_company_currency_day_uq").on(
      table.companyId,
      table.currency,
      table.day,
    ),
    currencyCheck: check(
      "business_fx_rates_currency_check",
      sql`${table.currency} ~ '^[A-Z]{3}$' and ${table.currency} <> 'USD'`,
    ),
    rateCheck: check("business_fx_rates_rate_check", sql`${table.usdPerUnit} > 0`),
    sourceCheck: check("business_fx_rates_source_check", sql`${table.source} in ('manual')`),
  }),
);

/**
 * Fork (finance): the close of a month (phase 3); a reopened month goes back to `open` and
 * keeps its history. doc/business-finance.md §2.3.13
 */
export const businessMonthCloses = pgTable(
  "business_month_closes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    month: text("month").notNull(),
    state: text("state").notNull().default("open"),
    /** Snapshot at close: sources complete, invoices entered, store reports, in-app ads final (doc §6.5). */
    checklist: jsonb("checklist").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    /** Store payout reports keyed by source id (doc §6.6.6). */
    storeReports: jsonb("store_reports")
      .$type<Record<string, {
        receivedAt: string;
        currency: string;
        lines: Array<{ category: string; amountCents: string; country?: string }>;
      }>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** Recurring keys the owner marked "Girildi say" for this month. */
    dismissedReminders: jsonb("dismissed_reminders").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** Estimated vs final per line at close, and the month summary saved with the close. */
    diff: jsonb("diff").$type<Array<Record<string, unknown>>>().notNull().default(sql`'[]'::jsonb`),
    summary: jsonb("summary").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closedByUserId: text("closed_by_user_id"),
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    reopenedByUserId: text("reopened_by_user_id"),
    /** At most 500 characters, checked by the service. */
    reopenReason: text("reopen_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyMonthUq: uniqueIndex("business_month_closes_company_month_uq").on(table.companyId, table.month),
    monthCheck: check("business_month_closes_month_check", sql`${table.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    stateCheck: check("business_month_closes_state_check", sql`${table.state} in ('open','closed')`),
    closedCheck: check(
      "business_month_closes_closed_check",
      sql`${table.state} <> 'closed' or ${table.closedAt} is not null`,
    ),
  }),
);
