/**
 * Fork (finance) phase 3: the long-term cohort reads of a server-pull claim (doc/business-finance.md §6.5 "Beyond 60
 * days", §8.8.2's phase-3 row, §13.3 item 27). They extend the phase-2 returns reads (`pull-returns.ts`) so the cohort
 * ages beyond 60 days (`BUSINESS_LONG_TERM_AGES`: 120, 180, 270, 365) reach `business_cohort_returns` for install days
 * old enough, and they run only where those reads run: inside a claim of a connected, eligible server-pull source, after
 * its windows and the day's phase-2 reads, within the same request and time budget and through the process-wide spacer
 * (§8.3). A source that is not connected is never claimed, so never read. The provider declares them with
 * `appCohorts` (`BusinessPullReturnsReader`); the Adapty reader has it while `BUSINESS_FINANCE_FEATURES.longTerm` is on.
 *
 * What is read: install days at least 120 days old (older than Getiri's 120-day look-back, so a long read never touches
 * a phase-2 row of the look-back) and not older than the batch writer accepts (`UTC today − 400`, plus a margin), in
 * calendar-month chunks (at most 31 install days, one cohort request each, `renewal_days` 60, 120, 180, 270, 365):
 *   - per campaign of the source's product (the campaigns the phase-2 reads use, `loadBusinessReturnsCampaigns`, over the
 *     long range), its seen days of the month, with the `attribution_campaign` filter (scope `campaign` rows);
 *   - once per month without a campaign filter (`appCohorts`: every install of the app, scope `all` rows), the product's
 *     multiplier that forecasts fall back to.
 * A chunk is read when it is fully mature for an age (its last install day is that many days old) and some day of it
 * lacks that age's final row, so each month is read about once per age (at 120, 180, 270 and 365 days) instead of every
 * day: the first read also writes the day-60 rows the multipliers divide by, and a value Adapty still marks open is read
 * again the next day (its row is missing). A row counts only when it was read after every owner's re-pull that reaches
 * it (review 2 decision D: a re-pull from F reaches the age-A rows of install days from F − A), so "Şu günden yeniden
 * çek" reaches the long ages too. Rows are written through the batch writer like every cohort row (upserted, never
 * zeroed). Every query filters by the source's company (H5); nothing here logs an amount or a name.
 */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { businessCampaigns, businessCohortReturns, type businessDataSources, type Db } from "@paperclipai/db";
import {
  BUSINESS_INGEST_LIMITS,
  BUSINESS_LONG_TERM_AGES,
  BUSINESS_LONG_TERM_BASE_AGE,
  addDays,
  businessAddMonths,
  businessMonthFirstDay,
  businessMonthLastDay,
  businessMonthOfDay,
  dayDiff,
  type BusinessDay,
  type BusinessMonth,
} from "@paperclipai/shared";
import {
  businessReturnsReadAfter,
  type BusinessPullReturnsReader,
  type BusinessReturnsCampaign,
  type BusinessReturnsItem,
  type BusinessReturnsRereadRequest,
} from "./pull-schedule.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type SourceRow = typeof businessDataSources.$inferSelect;

/** The `renewal_days` of a long-term read: the day-60 value the multipliers divide by, then the long ages (§6.5). */
export const BUSINESS_LONG_TERM_COHORT_AGES: readonly number[] = [BUSINESS_LONG_TERM_BASE_AGE, ...BUSINESS_LONG_TERM_AGES];
/** An install day enters the long-term reads at this age: older than Getiri's 120-day look-back (§4.4). */
export const BUSINESS_LONG_TERM_FIRST_AGE: number = BUSINESS_LONG_TERM_AGES[0];
/**
 * The oldest install day read is this many days after the batch writer's limit (`UTC today − 400`), so a claim that ends
 * after midnight UTC never sends a day the writer now refuses as too old.
 */
export const BUSINESS_LONG_TERM_FLOOR_MARGIN_DAYS = 2;
/** The key of the app's own chunks in `held` (campaign chunks use the campaign id). */
export const BUSINESS_LONG_TERM_APP_KEY = "app";

const ID_CHUNK = 500;

/** What a chunk already holds at one age: install days with a final row, and when the oldest of them was read. */
export interface BusinessLongTermHeld {
  days: number;
  /** The earliest `measured_at` among those rows (epoch ms); null when none. */
  readAt: number | null;
}

/**
 * Whether a returns read is a long-term read (its `ages` name the long ages; `campaignKey` null is the app's). Phase-3
 * integration, decision 2: such a read's failure never fails its claim (`pull-service.ts`, `long-term-reads.ts`).
 */
export function isBusinessLongTermItem(item: BusinessReturnsItem): boolean {
  return item.kind === "cohort" && item.ages !== undefined;
}

/** `held` key of a chunk at one age: `<campaign id | "app">|<YYYY-MM>|<age>`. */
export function businessLongTermHeldKey(owner: string, month: BusinessMonth, ageDays: number): string {
  return `${owner}|${month}|${ageDays}`;
}

/** The first install day the long-term reads may write (`oldestDay` + the margin). */
export function businessLongTermFloor(input: { asOfDay: BusinessDay; oldestDay?: BusinessDay | null }): BusinessDay {
  const oldest = input.oldestDay ?? addDays(input.asOfDay, -BUSINESS_INGEST_LIMITS.maxPastDays);
  return addDays(oldest, BUSINESS_LONG_TERM_FLOOR_MARGIN_DAYS);
}

const laterDay = (a: BusinessDay, b: BusinessDay) => (a > b ? a : b);
const earlierDay = (a: BusinessDay, b: BusinessDay) => (a < b ? a : b);

/**
 * The long-term reads of a day, in claim order (pure). Months from the newest one whose chunk is 120 days old back to the
 * floor's month; per month the app's chunk (scope `all`), then each campaign's chunk (its seen days of the month, by key).
 * A chunk is due when, for some age of `BUSINESS_LONG_TERM_COHORT_AGES` its last install day has reached, it holds fewer
 * final rows than it has days, or the oldest of them was read before an owner's re-pull that reaches it. No campaign, no
 * read: the forecasts are for campaigns, so the app's chunks are read only next to them.
 */
export function businessLongTermReturnsPlan(input: {
  asOfDay: BusinessDay;
  floor: BusinessDay;
  campaigns: readonly BusinessReturnsCampaign[];
  held: ReadonlyMap<string, BusinessLongTermHeld>;
  requests: readonly BusinessReturnsRereadRequest[];
}): BusinessReturnsItem[] {
  const longTo = addDays(input.asOfDay, -BUSINESS_LONG_TERM_FIRST_AGE);
  if (input.campaigns.length === 0 || longTo < input.floor) return [];
  const campaigns = [...input.campaigns].sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : a.campaignId < b.campaignId ? -1 : a.campaignId > b.campaignId ? 1 : 0);
  const due = (owner: string, month: BusinessMonth, range: { from: BusinessDay; to: BusinessDay }): boolean => {
    if (range.to > longTo) return false;
    const days = dayDiff(range.to, range.from) + 1;
    for (const ageDays of BUSINESS_LONG_TERM_COHORT_AGES) {
      if (dayDiff(input.asOfDay, range.to) < ageDays) continue;
      const held = input.held.get(businessLongTermHeldKey(owner, month, ageDays));
      if (!held || held.days < days) return true;
      const after = businessReturnsReadAfter(input.requests, range.to, { reachDays: ageDays });
      if (after !== null && (held.readAt === null || held.readAt < after)) return true;
    }
    return false;
  };
  const items: BusinessReturnsItem[] = [];
  const oldestMonth = businessMonthOfDay(input.floor);
  for (let month = businessMonthOfDay(longTo); month >= oldestMonth; month = businessAddMonths(month, -1)) {
    const monthFrom = laterDay(businessMonthFirstDay(month), input.floor);
    const monthTo = businessMonthLastDay(month);
    if (due(BUSINESS_LONG_TERM_APP_KEY, month, { from: monthFrom, to: monthTo })) {
      // No campaign key: the app's every install (scope `all`, `appCohorts`).
      items.push({ kind: "cohort", campaignKey: null, installFrom: monthFrom, installTo: monthTo, backfill: true, ages: BUSINESS_LONG_TERM_COHORT_AGES });
    }
    for (const campaign of campaigns) {
      const from = laterDay(monthFrom, campaign.firstSeenDay);
      const to = earlierDay(monthTo, campaign.lastSeenDay);
      if (from > to || !due(campaign.campaignId, month, { from, to })) continue;
      items.push({ kind: "cohort", campaignKey: campaign.key, installFrom: from, installTo: to, backfill: true, ages: BUSINESS_LONG_TERM_COHORT_AGES });
    }
  }
  return items;
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

const monthOf = sql<string>`to_char(${businessCohortReturns.installDay}, 'YYYY-MM')`;
const heldDays = sql<number>`count(distinct ${businessCohortReturns.installDay})::int`;
const heldReadAt = sql<string | null>`(floor(extract(epoch from min(${businessCohortReturns.measuredAt})) * 1000))::bigint::text`;

/**
 * What the source's long-term chunks already hold (`held`): per campaign (scope `campaign` rows linked to it, inside its
 * seen days) and for the app (scope `all` rows), per month and age, the install days from the floor to `asOfDay − 120`
 * with a final row of this source, and when the oldest of them was read.
 */
async function loadLongTermHeld(
  db: Db | DbTransaction,
  source: Pick<SourceRow, "id" | "companyId">,
  input: { floor: BusinessDay; longTo: BusinessDay; campaignIds: readonly string[] },
): Promise<Map<string, BusinessLongTermHeld>> {
  const held = new Map<string, BusinessLongTermHeld>();
  const record = (owner: string, month: string, ageDays: number, days: number, readAt: string | null) => {
    const parsed = readAt === null ? Number.NaN : Number(readAt);
    held.set(businessLongTermHeldKey(owner, month, ageDays), { days: Number(days), readAt: Number.isFinite(parsed) ? parsed : null });
  };
  const common = [
    eq(businessCohortReturns.companyId, source.companyId),
    eq(businessCohortReturns.sourceId, source.id),
    inArray(businessCohortReturns.ageDays, [...BUSINESS_LONG_TERM_COHORT_AGES]),
    gte(businessCohortReturns.installDay, input.floor),
    lte(businessCohortReturns.installDay, input.longTo),
  ];
  const appRows = await db
    .select({ month: monthOf, ageDays: businessCohortReturns.ageDays, days: heldDays, readAt: heldReadAt })
    .from(businessCohortReturns)
    .where(and(...common, eq(businessCohortReturns.scope, "all")))
    .groupBy(monthOf, businessCohortReturns.ageDays);
  for (const row of appRows) record(BUSINESS_LONG_TERM_APP_KEY, row.month, row.ageDays, row.days, row.readAt);
  for (const part of chunks(input.campaignIds, ID_CHUNK)) {
    const rows = await db
      .select({ campaignId: businessCohortReturns.businessCampaignId, month: monthOf, ageDays: businessCohortReturns.ageDays, days: heldDays, readAt: heldReadAt })
      .from(businessCohortReturns)
      .innerJoin(
        businessCampaigns,
        and(eq(businessCampaigns.id, businessCohortReturns.businessCampaignId), eq(businessCampaigns.companyId, source.companyId)),
      )
      .where(and(
        ...common,
        eq(businessCohortReturns.scope, "campaign"),
        inArray(businessCohortReturns.businessCampaignId, part),
        // Only the campaign's seen days make up its chunks, so rows outside them never fill a chunk's count.
        gte(businessCohortReturns.installDay, businessCampaigns.firstSeenDay),
        lte(businessCohortReturns.installDay, businessCampaigns.lastSeenDay),
      ))
      .groupBy(businessCohortReturns.businessCampaignId, monthOf, businessCohortReturns.ageDays);
    for (const row of rows) if (row.campaignId !== null) record(row.campaignId, row.month, row.ageDays, row.days, row.readAt);
  }
  return held;
}

/**
 * The long-term reads of a source's day (see the file comment), after the phase-2 reads. None while the provider has no
 * long-term read (`appCohorts`), the source reads no campaign, or no install day in the writer's range is 120 days old.
 * `campaigns` are the phase-2 reads' campaigns of the source's product over the long range
 * (`loadBusinessReturnsCampaigns`, by the caller, which owns that rule).
 */
export async function loadBusinessLongTermItems(
  db: Db | DbTransaction,
  source: Pick<SourceRow, "id" | "companyId">,
  input: {
    asOfDay: BusinessDay;
    floor: BusinessDay;
    reader: Pick<BusinessPullReturnsReader, "appCohorts">;
    campaigns: readonly BusinessReturnsCampaign[];
    requests: readonly BusinessReturnsRereadRequest[];
  },
): Promise<BusinessReturnsItem[]> {
  const longTo = addDays(input.asOfDay, -BUSINESS_LONG_TERM_FIRST_AGE);
  if (!input.reader.appCohorts || input.campaigns.length === 0 || longTo < input.floor) return [];
  const held = await loadLongTermHeld(db, source, { floor: input.floor, longTo, campaignIds: input.campaigns.map((campaign) => campaign.campaignId) });
  return businessLongTermReturnsPlan({ asOfDay: input.asOfDay, floor: input.floor, campaigns: input.campaigns, held, requests: input.requests });
}
