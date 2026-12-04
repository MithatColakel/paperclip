import { pgTable, uuid, text, timestamp, integer, numeric, date, boolean, index, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { companies } from "./companies.js";
import { projects } from "./projects.js";
import { businessCampaigns, businessDataSources } from "./business_finance.js";

/**
 * Fork (finance) plan 2026-12-04, Faz 1 (doc/business-finance.md §8.8.8): what the server pull's insight
 * reads keep for the 1-year forecast. Counts, cents and labels only; nothing here reaches the ledger, the P&L or a budget.
 * The pull is the only writer (`insights-write.ts`), always for one source of the row's company.
 */

const DURATIONS = "'weekly','monthly','two_months','three_months','six_months','annual','lifetime'";

/** A segment: the whole app (`all`, value ''), a plan type, an upper-case country code, or a keyword id. */
function segmentCheck(kind: AnyPgColumn, value: AnyPgColumn): SQL {
  return sql`(${kind} = 'all' and ${value} = '')
    or (${kind} = 'duration' and ${value} in (${sql.raw(DURATIONS)}))
    or (${kind} = 'country' and ${value} ~ '^[A-Z]{2}$')
    or (${kind} = 'keyword' and ${value} ~ '^[A-Za-z0-9._:-]{1,64}$')`;
}

/**
 * Cumulative revenue of an app, plan-type, country or keyword cohort (a week or a month of installs) at 7 … 365 days,
 * written once the age is final. Upserted: the latest read wins.
 */
export const businessCohortCurves = pgTable(
  "business_cohort_curves",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    segmentKind: text("segment_kind").notNull(),
    segmentValue: text("segment_value").notNull().default(""),
    cohortUnit: text("cohort_unit").notNull(),
    /** First install day of the cohort: a Monday (week) or the 1st (month), in the finance time zone. */
    cohortStart: date("cohort_start", { mode: "string" }).notNull(),
    ageDays: integer("age_days").notNull(),
    grossCents: numeric("gross_cents", { precision: 24, scale: 7 }).notNull(),
    proceedsCents: numeric("proceeds_cents", { precision: 24, scale: 7 }).notNull(),
    netCents: numeric("net_cents", { precision: 24, scale: 7 }).notNull(),
    paidSubscribers: integer("paid_subscribers"),
    installs: integer("installs"),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    cohortUq: uniqueIndex("business_cohort_curves_cohort_uq").on(
      table.companyId, table.sourceId, table.segmentKind, table.segmentValue, table.cohortUnit, table.cohortStart, table.ageDays,
    ),
    companySegmentIdx: index("business_cohort_curves_company_segment_idx").on(
      table.companyId, table.segmentKind, table.segmentValue, table.cohortUnit, table.cohortStart,
    ),
    segmentCheck: check("business_cohort_curves_segment_check", segmentCheck(table.segmentKind, table.segmentValue)),
    unitCheck: check("business_cohort_curves_unit_check", sql`${table.cohortUnit} in ('week','month')`),
    ageCheck: check("business_cohort_curves_age_check", sql`${table.ageDays} in (7,14,30,60,90,180,270,365)`),
    moneyCheck: check(
      "business_cohort_curves_money_check",
      sql`${table.grossCents} >= 0 and ${table.proceedsCents} >= 0 and ${table.netCents} >= 0`,
    ),
    countsCheck: check(
      "business_cohort_curves_counts_check",
      sql`(${table.paidSubscribers} is null or ${table.paidSubscribers} >= 0) and (${table.installs} is null or ${table.installs} >= 0)`,
    ),
  }),
);

/**
 * The provider's own revenue forecast of a cohort for 3 … 24 months, one row per cohort, horizon and week of reading
 * (`measured_week`, the Monday of the read day; a later read of the same week replaces it), so the forecasts can be
 * compared with what the cohorts later earned. Only horizons the provider forecasts on the read day are kept.
 */
export const businessCohortPredictions = pgTable(
  "business_cohort_predictions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    segmentKind: text("segment_kind").notNull(),
    segmentValue: text("segment_value").notNull().default(""),
    cohortUnit: text("cohort_unit").notNull(),
    cohortStart: date("cohort_start", { mode: "string" }).notNull(),
    horizonMonths: integer("horizon_months").notNull(),
    measuredWeek: date("measured_week", { mode: "string" }).notNull(),
    grossCents: numeric("gross_cents", { precision: 24, scale: 7 }).notNull(),
    proceedsCents: numeric("proceeds_cents", { precision: 24, scale: 7 }).notNull(),
    netCents: numeric("net_cents", { precision: 24, scale: 7 }).notNull(),
    ltvNetCents: numeric("ltv_net_cents", { precision: 24, scale: 7 }),
    paidSubscribers: integer("paid_subscribers"),
    installs: integer("installs"),
    realizedNetCents: numeric("realized_net_cents", { precision: 24, scale: 7 }),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    forecastUq: uniqueIndex("business_cohort_predictions_forecast_uq").on(
      table.companyId, table.sourceId, table.segmentKind, table.segmentValue, table.cohortUnit, table.cohortStart,
      table.horizonMonths, table.measuredWeek,
    ),
    companySegmentIdx: index("business_cohort_predictions_company_segment_idx").on(
      table.companyId, table.segmentKind, table.segmentValue, table.cohortUnit, table.cohortStart,
    ),
    segmentCheck: check("business_cohort_predictions_segment_check", segmentCheck(table.segmentKind, table.segmentValue)),
    unitCheck: check("business_cohort_predictions_unit_check", sql`${table.cohortUnit} in ('week','month')`),
    horizonCheck: check("business_cohort_predictions_horizon_check", sql`${table.horizonMonths} in (3,6,9,12,18,24)`),
    moneyCheck: check(
      "business_cohort_predictions_money_check",
      sql`${table.grossCents} >= 0 and ${table.proceedsCents} >= 0 and ${table.netCents} >= 0
        and (${table.ltvNetCents} is null or ${table.ltvNetCents} >= 0)
        and (${table.realizedNetCents} is null or ${table.realizedNetCents} >= 0)`,
    ),
    countsCheck: check(
      "business_cohort_predictions_counts_check",
      sql`(${table.paidSubscribers} is null or ${table.paidSubscribers} >= 0) and (${table.installs} is null or ${table.installs} >= 0)`,
    ),
  }),
);

/**
 * How many subscribers of a cohort month reached each retention step (0 = trial started, with trials only; 1 = first
 * payment; 2 … = later renewal periods), one row per step and week of reading. Late payers who recover from a billing
 * problem make an old step's count grow from one week's row to the next.
 */
export const businessRetentionSnapshots = pgTable(
  "business_retention_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    segmentKind: text("segment_kind").notNull(),
    segmentValue: text("segment_value").notNull().default(""),
    /** The 1st of the cohort month (the month the trial started, or the first payment without a trial). */
    cohortMonth: date("cohort_month", { mode: "string" }).notNull(),
    withTrial: boolean("with_trial").notNull(),
    step: integer("step").notNull(),
    subscribers: integer("subscribers").notNull(),
    measuredWeek: date("measured_week", { mode: "string" }).notNull(),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    stepUq: uniqueIndex("business_retention_snapshots_step_uq").on(
      table.companyId, table.sourceId, table.segmentKind, table.segmentValue, table.cohortMonth, table.withTrial, table.step,
      table.measuredWeek,
    ),
    companySegmentIdx: index("business_retention_snapshots_company_segment_idx").on(
      table.companyId, table.segmentKind, table.segmentValue, table.cohortMonth,
    ),
    segmentCheck: check("business_retention_snapshots_segment_check", segmentCheck(table.segmentKind, table.segmentValue)),
    stepCheck: check(
      "business_retention_snapshots_step_check",
      sql`${table.step} between 0 and 26 and (${table.step} > 0 or ${table.withTrial})`,
    ),
    countCheck: check("business_retention_snapshots_count_check", sql`${table.subscribers} >= 0`),
  }),
);

/**
 * Grace-period and billing-issue entries of one day, by campaign (the provider's attribution value), country or plan type;
 * `value` 'total' is the read's total of the day (written even when 0: the day was read) and 'none' the entries without
 * that attribution. A read replaces its event, dimension and days.
 */
export const businessSubscriptionEventDays = pgTable(
  "business_subscription_event_days",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    day: date("day", { mode: "string" }).notNull(),
    event: text("event").notNull(),
    dimension: text("dimension").notNull(),
    value: text("value").notNull(),
    count: integer("count").notNull(),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    dayUq: uniqueIndex("business_subscription_event_days_day_uq").on(
      table.companyId, table.sourceId, table.event, table.dimension, table.value, table.day,
    ),
    companyDayIdx: index("business_subscription_event_days_company_day_idx").on(table.companyId, table.event, table.dimension, table.day),
    eventCheck: check("business_subscription_event_days_event_check", sql`${table.event} in ('grace_period','billing_issue')`),
    dimensionCheck: check(
      "business_subscription_event_days_dimension_check",
      sql`${table.dimension} in ('campaign','country','duration')`,
    ),
    valueCheck: check("business_subscription_event_days_value_check", sql`char_length(${table.value}) between 1 and 100`),
    countCheck: check("business_subscription_event_days_count_check", sql`${table.count} >= 0`),
  }),
);

/**
 * One install week of one keyword id (Apple's keyword id, which the provider carries as its "creative"): installs,
 * trials, paid and the trials that ended with a billing issue or in the grace period. `keyword` 'total' is the week's
 * total (written even when 0: the week was read) and 'none' the installs without a keyword. A read replaces its week.
 */
export const businessKeywordFunnelWeeks = pgTable(
  "business_keyword_funnel_weeks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    sourceId: uuid("source_id").references(() => businessDataSources.id, { onDelete: "set null" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    /** The Monday of the install week, in the finance time zone. */
    weekStart: date("week_start", { mode: "string" }).notNull(),
    keyword: text("keyword").notNull(),
    installs: integer("installs").notNull(),
    trials: integer("trials").notNull(),
    paid: integer("paid").notNull(),
    trialBillingExits: integer("trial_billing_exits").notNull(),
    trialGraceExits: integer("trial_grace_exits").notNull(),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    weekUq: uniqueIndex("business_keyword_funnel_weeks_week_uq").on(table.companyId, table.sourceId, table.weekStart, table.keyword),
    companyKeywordIdx: index("business_keyword_funnel_weeks_company_keyword_idx").on(table.companyId, table.keyword, table.weekStart),
    keywordCheck: check(
      "business_keyword_funnel_weeks_keyword_check",
      sql`${table.keyword} in ('total','none') or ${table.keyword} ~ '^[A-Za-z0-9._:-]{1,64}$'`,
    ),
    countsCheck: check(
      "business_keyword_funnel_weeks_counts_check",
      sql`${table.installs} >= 0 and ${table.trials} >= 0 and ${table.paid} >= 0 and ${table.trialBillingExits} >= 0 and ${table.trialGraceExits} >= 0`,
    ),
  }),
);

/**
 * Fork (finance) plan 2026-12-04 Faz 2/4 (doc/business-finance.md §4.12): Paperclip's own forecast of each ad campaign,
 * kept once a week (the week of the as-of day), so later weeks can measure how far it was off (§7 item 5 of the plan:
 * "İsabet takibi"). Written by the pull after an Adapty source's insight reads, at most once a week per product.
 */
export const businessForecastSnapshots = pgTable(
  "business_forecast_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    businessCampaignId: uuid("business_campaign_id").notNull().references(() => businessCampaigns.id, { onDelete: "cascade" }),
    measuredWeek: date("measured_week", { mode: "string" }).notNull(),
    asOfDay: date("as_of_day", { mode: "string" }).notNull(),
    basis: text("basis").notNull(),
    modelSegment: text("model_segment").notNull(),
    roas7: numeric("roas7", { precision: 12, scale: 4 }),
    roas30: numeric("roas30", { precision: 12, scale: 4 }),
    roas30Adjusted: numeric("roas30_adjusted", { precision: 12, scale: 4 }),
    roas365Expected: numeric("roas365_expected", { precision: 12, scale: 4 }),
    roas365Low: numeric("roas365_low", { precision: 12, scale: 4 }),
    roas365High: numeric("roas365_high", { precision: 12, scale: 4 }),
    probabilityProfit: integer("probability_profit"),
    decision: text("decision").notNull(),
    spend30Cents: numeric("spend30_cents", { precision: 24, scale: 7 }).notNull(),
    measuredAt: timestamp("measured_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    weekUq: uniqueIndex("business_forecast_snapshots_week_uq").on(table.companyId, table.businessCampaignId, table.measuredWeek),
    companyWeekIdx: index("business_forecast_snapshots_company_week_idx").on(table.companyId, table.measuredWeek),
    basisCheck: check("business_forecast_snapshots_basis_check", sql`${table.basis} in ('d30','d7','prior')`),
    decisionCheck: check("business_forecast_snapshots_decision_check", sql`${table.decision} in ('grow','keep','improve','stop','early')`),
    probabilityCheck: check(
      "business_forecast_snapshots_probability_check",
      sql`${table.probabilityProfit} is null or ${table.probabilityProfit} between 0 and 100`,
    ),
  }),
);
