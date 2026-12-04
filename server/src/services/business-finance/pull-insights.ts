/**
 * Fork (finance) plan 2026-12-04, Faz 1: which insight reads a server-pull source makes on a day (doc/business-finance.md
 * §8.8.8; plan `doc/plans/2026-12-04-finans-roas-ltv-kampanya-analizi.md` §5.6). They come after every returns read of
 * the day (`pull-returns.ts`), inside the same claim budget and spacing, and only for a provider with an insight read.
 *
 * Every day, newest first:
 * - cohort curves (and the provider's forecast in the same answer): the whole app's monthly cohorts of the last two years
 *   and weekly cohorts of the last half year; each plan type's and each ad country's monthly cohorts of the last two years;
 * - grace-period and billing-issue entries of the last week, by campaign, country and plan type;
 * - the keyword funnel of the current install week and the two before;
 * - weekly cohort curves of the keywords with the most installs in the last four weeks.
 * Once a week: each retained plan type's retention of each of the last twelve cohort months (a month read this week is
 * not read again until next Monday, so a week's row shows how far late payers came back).
 * Once: the older days of the events (back 120 days) and the older keyword weeks (back 13 weeks) that hold no row yet.
 *
 * The markers are the rows themselves: the events' `total` row per day, the keyword funnel's `total` row per week and the
 * newest `measured_week` per retention cohort month. Every query filters by the source's company (H5).
 */
import { and, desc, eq, gte, lte, max, sql } from "drizzle-orm";
import {
  businessCampaigns,
  businessKeywordFunnelWeeks,
  businessRetentionSnapshots,
  businessSubscriptionEventDays,
  type businessDataSources,
  type Db,
} from "@paperclipai/db";
import {
  BUSINESS_EVENT_DIMENSIONS,
  BUSINESS_INSIGHT_NONE,
  BUSINESS_INSIGHT_TOTAL,
  BUSINESS_SUBSCRIPTION_EVENT_KINDS,
  addDays,
  businessWeekStart,
  type BusinessDay,
  type BusinessEventDimension,
  type BusinessInsightRead,
  type BusinessSubscriptionDuration,
  type BusinessSubscriptionEventKind,
} from "@paperclipai/shared";
import type { BusinessReturnsItem } from "./pull-schedule.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type SourceRow = typeof businessDataSources.$inferSelect;

/** Monthly cohorts are read back this many months (the provider forecasts up to 24 months). */
export const BUSINESS_INSIGHT_CURVE_MONTHS = 24;
/** The whole app's weekly cohorts are read back this many weeks. */
export const BUSINESS_INSIGHT_CURVE_WEEKS = 26;
/** Plan types whose cohorts are read (Securefield 2026-12: ~90 % weekly, ~6 % monthly, ~3 % annual payers). */
export const BUSINESS_INSIGHT_CURVE_DURATIONS: readonly BusinessSubscriptionDuration[] = ["weekly", "monthly", "annual"];
/** Plan types whose retention is read (an annual plan renews once a year: no curve within the year). */
export const BUSINESS_INSIGHT_RETENTION_DURATIONS: readonly BusinessSubscriptionDuration[] = ["weekly", "monthly"];
/** Retention is read for this many cohort months, the current one included. */
export const BUSINESS_INSIGHT_RETENTION_MONTHS = 12;
/** At most this many ad countries get their own cohorts (the countries of the product's ad campaigns). */
export const BUSINESS_INSIGHT_MAX_COUNTRIES = 12;
/** Events of the last week are read again every day; older days once, back this far, in ranges of at most 31 days. */
export const BUSINESS_INSIGHT_EVENT_REREAD_DAYS = 7;
export const BUSINESS_INSIGHT_EVENT_LOOKBACK_DAYS = 120;
export const BUSINESS_INSIGHT_EVENT_CHUNK_DAYS = 31;
/** The keyword funnel of the current install week and the two before is read every day; older weeks once, back 13 weeks. */
export const BUSINESS_INSIGHT_KEYWORD_REREAD_WEEKS = 3;
export const BUSINESS_INSIGHT_KEYWORD_LOOKBACK_WEEKS = 13;
/** Keyword curves: the keywords with the most installs over the last four weeks, at least this many installs each. */
export const BUSINESS_INSIGHT_TOP_KEYWORDS = 6;
export const BUSINESS_INSIGHT_KEYWORD_MIN_INSTALLS = 100;
export const BUSINESS_INSIGHT_KEYWORD_CURVE_WEEKS = 13;

const COUNTRY = /^[A-Z]{2}$/;
const KEYWORD = /^[A-Za-z0-9._:-]{1,64}$/;

/** What the day's plan knows from the database. */
export interface BusinessInsightPlanInput {
  asOfDay: BusinessDay;
  /** Upper-case ISO codes of the product's ad campaigns. */
  countries: readonly string[];
  /** Keyword ids, most installs first. */
  topKeywords: readonly string[];
  /** `<duration>:<cohort month>` → the newest week its retention was read. */
  retentionReadWeeks: ReadonlyMap<string, BusinessDay>;
  /** `<event>:<dimension>` → the days that hold the read's total row. */
  eventDaysRead: ReadonlyMap<string, ReadonlySet<BusinessDay>>;
  /** Install weeks that hold the keyword funnel's total row. */
  keywordWeeksRead: ReadonlySet<BusinessDay>;
}

function monthsBack(day: BusinessDay, months: number): BusinessDay {
  const [year, month] = day.split("-").map(Number) as [number, number];
  const index = year * 12 + (month - 1) - months;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}-01`;
}
function monthEnd(day: BusinessDay): BusinessDay {
  return addDays(monthsBack(day, -1), -1);
}
const insight = (read: BusinessInsightRead, backfill = false): BusinessReturnsItem => ({ kind: "insight", insight: read, backfill });

/** The day's insight reads in claim order (see the file comment). Pure: the database facts come in `input`. */
export function businessInsightPlan(input: BusinessInsightPlanInput): BusinessReturnsItem[] {
  const day = input.asOfDay;
  const monthsFrom = monthsBack(day, BUSINESS_INSIGHT_CURVE_MONTHS - 1);
  const weeksFrom = addDays(businessWeekStart(day), -7 * (BUSINESS_INSIGHT_CURVE_WEEKS - 1));
  const daily: BusinessReturnsItem[] = [
    insight({ read: "curves", segment: { kind: "all", value: "" }, unit: "month", from: monthsFrom, to: day }),
    insight({ read: "curves", segment: { kind: "all", value: "" }, unit: "week", from: weeksFrom, to: day }),
    ...BUSINESS_INSIGHT_CURVE_DURATIONS.map((duration) =>
      insight({ read: "curves", segment: { kind: "duration", value: duration }, unit: "month", from: monthsFrom, to: day })),
    ...[...new Set(input.countries)].filter((code) => COUNTRY.test(code)).sort().slice(0, BUSINESS_INSIGHT_MAX_COUNTRIES).map((code) =>
      insight({ read: "curves", segment: { kind: "country", value: code }, unit: "month", from: monthsFrom, to: day })),
  ];
  const eventsFrom = addDays(day, -(BUSINESS_INSIGHT_EVENT_REREAD_DAYS - 1));
  for (const event of BUSINESS_SUBSCRIPTION_EVENT_KINDS) {
    for (const dimension of BUSINESS_EVENT_DIMENSIONS) daily.push(insight({ read: "events", event, dimension, from: eventsFrom, to: day }));
  }
  const currentWeek = businessWeekStart(day);
  for (let index = 0; index < BUSINESS_INSIGHT_KEYWORD_REREAD_WEEKS; index += 1) {
    const weekStart = addDays(currentWeek, -7 * index);
    daily.push(insight({ read: "keywordFunnel", weekStart, to: index === 0 ? day : addDays(weekStart, 6) }));
  }
  const keywordFrom = addDays(currentWeek, -7 * (BUSINESS_INSIGHT_KEYWORD_CURVE_WEEKS - 1));
  for (const keyword of input.topKeywords.filter((id) => KEYWORD.test(id)).slice(0, BUSINESS_INSIGHT_TOP_KEYWORDS)) {
    daily.push(insight({ read: "curves", segment: { kind: "keyword", value: keyword }, unit: "week", from: keywordFrom, to: day }));
  }

  const weekly: BusinessReturnsItem[] = [];
  for (const duration of BUSINESS_INSIGHT_RETENTION_DURATIONS) {
    for (let index = 0; index < BUSINESS_INSIGHT_RETENTION_MONTHS; index += 1) {
      const cohortMonth = monthsBack(day, index);
      const readWeek = input.retentionReadWeeks.get(`${duration}:${cohortMonth}`);
      if (readWeek !== undefined && readWeek >= currentWeek) continue;
      // A past cohort month is read to its last day; the current one up to the day (its later days have no subscriber yet).
      const to = index === 0 ? day : monthEnd(cohortMonth);
      weekly.push(insight({ read: "retention", segment: { kind: "duration", value: duration }, withTrial: false, from: cohortMonth, to }));
    }
  }

  const backfill: BusinessReturnsItem[] = [];
  const oldestEventDay = addDays(day, -(BUSINESS_INSIGHT_EVENT_LOOKBACK_DAYS - 1));
  for (const event of BUSINESS_SUBSCRIPTION_EVENT_KINDS) {
    for (const dimension of BUSINESS_EVENT_DIMENSIONS) {
      const read = input.eventDaysRead.get(`${event}:${dimension}`);
      for (let end = addDays(eventsFrom, -1); end >= oldestEventDay;) {
        const start = addDays(end, -(BUSINESS_INSIGHT_EVENT_CHUNK_DAYS - 1)) > oldestEventDay ? addDays(end, -(BUSINESS_INSIGHT_EVENT_CHUNK_DAYS - 1)) : oldestEventDay;
        let missing = false;
        for (let at = start; at <= end && !missing; at = addDays(at, 1)) missing = !read?.has(at);
        if (missing) backfill.push(insight({ read: "events", event, dimension, from: start, to: end }, true));
        end = addDays(start, -1);
      }
    }
  }
  for (let index = BUSINESS_INSIGHT_KEYWORD_REREAD_WEEKS; index < BUSINESS_INSIGHT_KEYWORD_LOOKBACK_WEEKS; index += 1) {
    const weekStart = addDays(currentWeek, -7 * index);
    if (!input.keywordWeeksRead.has(weekStart)) backfill.push(insight({ read: "keywordFunnel", weekStart, to: addDays(weekStart, 6) }, true));
  }
  return [...daily, ...weekly, ...backfill];
}

/**
 * The day's insight reads of a source (`businessInsightPlan`), from what the database holds: the countries of the product's
 * ad campaigns, the keywords with the most installs over the last four weeks, and the markers of the reads already made.
 */
export async function loadBusinessInsightItems(
  db: Db | DbTransaction,
  source: Pick<SourceRow, "id" | "companyId" | "projectId">,
  input: { asOfDay: BusinessDay },
): Promise<BusinessReturnsItem[]> {
  const countries = new Set<string>();
  if (source.projectId !== null) {
    const campaigns = await db
      .select({ countries: businessCampaigns.countries })
      .from(businessCampaigns)
      .where(and(
        eq(businessCampaigns.companyId, source.companyId),
        eq(businessCampaigns.projectId, source.projectId),
        eq(businessCampaigns.kind, "ad_campaign"),
        gte(businessCampaigns.lastSeenDay, addDays(input.asOfDay, -90)),
      ));
    for (const row of campaigns) for (const code of row.countries ?? []) if (typeof code === "string") countries.add(code.toUpperCase());
  }

  const currentWeek = businessWeekStart(input.asOfDay);
  const keywordFrom = addDays(currentWeek, -7 * 4);
  const installs = sql<number>`sum(${businessKeywordFunnelWeeks.installs})::int`;
  const keywords = await db
    .select({ keyword: businessKeywordFunnelWeeks.keyword, installs })
    .from(businessKeywordFunnelWeeks)
    .where(and(
      eq(businessKeywordFunnelWeeks.companyId, source.companyId),
      eq(businessKeywordFunnelWeeks.sourceId, source.id),
      gte(businessKeywordFunnelWeeks.weekStart, keywordFrom),
      sql`${businessKeywordFunnelWeeks.keyword} not in (${BUSINESS_INSIGHT_TOTAL}, ${BUSINESS_INSIGHT_NONE})`,
    ))
    .groupBy(businessKeywordFunnelWeeks.keyword)
    .orderBy(desc(installs), businessKeywordFunnelWeeks.keyword)
    .limit(BUSINESS_INSIGHT_TOP_KEYWORDS);
  const topKeywords = keywords.filter((row) => row.installs >= BUSINESS_INSIGHT_KEYWORD_MIN_INSTALLS).map((row) => row.keyword);

  const retentionFrom = monthsBack(input.asOfDay, BUSINESS_INSIGHT_RETENTION_MONTHS - 1);
  const retention = await db
    .select({ duration: businessRetentionSnapshots.segmentValue, cohortMonth: businessRetentionSnapshots.cohortMonth, week: max(businessRetentionSnapshots.measuredWeek) })
    .from(businessRetentionSnapshots)
    .where(and(
      eq(businessRetentionSnapshots.companyId, source.companyId),
      eq(businessRetentionSnapshots.sourceId, source.id),
      eq(businessRetentionSnapshots.segmentKind, "duration"),
      eq(businessRetentionSnapshots.withTrial, false),
      gte(businessRetentionSnapshots.cohortMonth, retentionFrom),
    ))
    .groupBy(businessRetentionSnapshots.segmentValue, businessRetentionSnapshots.cohortMonth);
  const retentionReadWeeks = new Map<string, BusinessDay>();
  for (const row of retention) if (row.week) retentionReadWeeks.set(`${row.duration}:${row.cohortMonth}`, row.week);

  const eventsTo = addDays(input.asOfDay, -BUSINESS_INSIGHT_EVENT_REREAD_DAYS);
  const events = await db
    .select({ event: businessSubscriptionEventDays.event, dimension: businessSubscriptionEventDays.dimension, day: businessSubscriptionEventDays.day })
    .from(businessSubscriptionEventDays)
    .where(and(
      eq(businessSubscriptionEventDays.companyId, source.companyId),
      eq(businessSubscriptionEventDays.sourceId, source.id),
      eq(businessSubscriptionEventDays.value, BUSINESS_INSIGHT_TOTAL),
      gte(businessSubscriptionEventDays.day, addDays(input.asOfDay, -(BUSINESS_INSIGHT_EVENT_LOOKBACK_DAYS - 1))),
      lte(businessSubscriptionEventDays.day, eventsTo),
    ));
  const eventDaysRead = new Map<string, Set<BusinessDay>>();
  for (const row of events) {
    const key = `${row.event as BusinessSubscriptionEventKind}:${row.dimension as BusinessEventDimension}`;
    const days = eventDaysRead.get(key) ?? new Set<BusinessDay>();
    days.add(row.day);
    eventDaysRead.set(key, days);
  }

  const weeks = await db
    .select({ weekStart: businessKeywordFunnelWeeks.weekStart })
    .from(businessKeywordFunnelWeeks)
    .where(and(
      eq(businessKeywordFunnelWeeks.companyId, source.companyId),
      eq(businessKeywordFunnelWeeks.sourceId, source.id),
      eq(businessKeywordFunnelWeeks.keyword, BUSINESS_INSIGHT_TOTAL),
      gte(businessKeywordFunnelWeeks.weekStart, addDays(currentWeek, -7 * BUSINESS_INSIGHT_KEYWORD_LOOKBACK_WEEKS)),
    ));
  const keywordWeeksRead = new Set(weeks.map((row) => row.weekStart));

  return businessInsightPlan({ asOfDay: input.asOfDay, countries: [...countries], topKeywords, retentionReadWeeks, eventDaysRead, keywordWeeksRead });
}

