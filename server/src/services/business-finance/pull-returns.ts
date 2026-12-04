/**
 * Fork (finance) phase 2: the returns reads of a server-pull claim (doc/business-finance.md §8.8.2 phase-2 rows, §4.4,
 * §4.7, §6.6): which reads a claim makes and how their rows reach the batch writer. The pull service
 * (`pull-service.ts`) runs them after a claim's windows, inside the claim's request and time budget.
 *
 * - Inputs (`loadBusinessReturnsItems`): the ad campaigns of the source's product, keyed by Adapty's
 *   `attribution_campaign` value (`business_campaigns.attribution_key`, else the external id: the Apple Ads campaign id,
 *   Phase 0). Only Apple Ads campaigns, or campaigns whose attribution key the owner set, are read: for another channel
 *   the external id is not known to be Adapty's value, and a zero cohort for a wrong key would read as a losing campaign.
 *   A key two campaigns of the company share is left out (the writer could link neither, §6.6.6). Plus the durable
 *   markers of older install days: this source's day-60 cohort rows and its funnel `installs` rows.
 *   `businessReturnsPlan` (pull-schedule.ts) turns them into the day's reads.
 * - Progress (`createBusinessReturnsProgress`): the reads a claim wrote are remembered per source and day in the
 *   process, so the passes that continue a day's reads never repeat one, and a read that failed or was refused goes
 *   last. A restart forgets it: the stored deadline (`next_pull_at`) brings the source back and the markers keep the
 *   older days from being read again; only the day's recent re-reads run once more. A read made before an owner's
 *   re-pull of its days, or before its screen's new mapping, is due again (review 2, decision D: `readSince`).
 * - Batches (`businessReturnsBatches`): cohort rows in batches that replace nothing (cohorts are only upserted, at most
 *   `cohortRows` rows a batch), and the funnel rows of each run of consecutive install days in one batch that replaces
 *   exactly the funnel's metrics on those days (§6.6.4).
 * - Screens (phase-2 integration, decision 2, 2026-11-29): the Adapty screens a Paperclip campaign's money settings name
 *   (`loadBusinessReturnsScreens`) are read over the campaign's days (`businessScreenReturnsPlan`: the last 7 days daily,
 *   older days once), one analytics request per screen and range, inside the same claim budget and spacing; their
 *   `screen_revenue_net` / `_gross` rows go through the batch writer in one batch per range, scoped to the screens read.
 *   No screen named, no read; a source that is not connected is never claimed, so never read.
 * - Re-reads (review 2, decision D, 2026-11-29): the owner's "Şu günden yeniden çek" re-reads returns data too. A marker
 *   counts only when it was read after every re-pull that reaches its day (`loadBusinessReturnsRereads`,
 *   `businessReturnsReadAfter`), and a screen's only after the screen's last mapping change (`mapped_at`, a corrected
 *   filter); the batch writer marks a returns row it read again even when its value stayed (cohorts `measured_at`, the
 *   funnel's and screens' `updated_at`), so a day read once after the request counts as read for good, restart or not.
 * - Long term (phase 3, `pull-long-term.ts`): for a provider with `appCohorts`, the day's plan ends with the cohort reads
 *   beyond 60 days (each campaign's and the app's install months at least 120 days old, at 60, 120, 180, 270 and 365
 *   days), written in one batch per install month.
 * - Insights (plan 2026-12-04 Faz 1, `pull-insights.ts`): for a provider with `insight`, the day's insight reads come last;
 *   their rows go to the insight writer (`insights-write.ts`), never into a batch.
 * Every query filters by the source's company (H5). No amount or name leaves this file in a log.
 */
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte } from "drizzle-orm";
import { activityLog, businessCampaigns, businessCohortReturns, businessMeasures, roadmapItems, type businessDataSources, type Db } from "@paperclipai/db";
import {
  BUSINESS_FINANCE_DEFAULT_TIME_ZONE,
  BUSINESS_INGEST_LIMITS,
  BUSINESS_RETURN_AGES,
  addDays,
  dayDiff,
  isBusinessDay,
  localDay,
  type BusinessDay,
  type BusinessInsightRows,
  type BusinessScreenFilter,
  type NormalizedBusinessBatch,
} from "@paperclipai/shared";
import type { BusinessIngestReplaces } from "./ingest-plan.js";
import { businessLongTermFloor, loadBusinessLongTermItems } from "./pull-long-term.js";
import { loadBusinessInsightItems } from "./pull-insights.js";
import {
  BUSINESS_FUNNEL_ATTRIBUTION_DAYS,
  BUSINESS_SCREEN_REREAD_DAYS,
  businessDayRuns,
  businessReturnsItemKey,
  businessReturnsItemReadAfter,
  businessReturnsPlan,
  businessReturnsRanges,
  businessReturnsReadAfter,
  businessScreenReturnsPlan,
  type BusinessPullReturnsReader,
  type BusinessReturnsCampaign,
  type BusinessReturnsItem,
  type BusinessReturnsRereadRequest,
  type BusinessReturnsScreen,
} from "./pull-schedule.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type SourceRow = typeof businessDataSources.$inferSelect;

/** The day-60 value: once it is final, an install day holds every return age (the backfill marker). */
const LAST_RETURN_AGE = BUSINESS_RETURN_AGES[BUSINESS_RETURN_AGES.length - 1];
/** The channel whose campaign id Adapty carries in `attribution_campaign` (Phase 0 part A). */
const ATTRIBUTED_CHANNEL = "apple_ads";
const ID_CHUNK = 500;
/** Review 2, decision D: the owner's newest re-pull requests a plan looks at (older ones were read again long ago). */
export const BUSINESS_RETURNS_REREAD_REQUESTS = 50;

/** A screen as the plan reads it, with its last mapping change (a new filter makes its older days unread). */
type LoadedReturnsScreen = BusinessReturnsScreen & { mappedAt: Date | null };

/**
 * Review 2, decision D: the owner's "Şu günden yeniden çek" requests of this source, newest first (the people's
 * `business_finance.resend_requested` rows; the system's outage-gap rows are the ledger's own and left out). `at` is the
 * row's `requestedAt` (the application clock the pull also writes with), else its time.
 */
export async function loadBusinessReturnsRereads(
  db: Db | DbTransaction,
  source: Pick<SourceRow, "id" | "companyId">,
): Promise<BusinessReturnsRereadRequest[]> {
  const rows = await db
    .select({ details: activityLog.details, createdAt: activityLog.createdAt })
    .from(activityLog)
    .where(and(
      eq(activityLog.companyId, source.companyId),
      eq(activityLog.entityType, "business_data_source"),
      eq(activityLog.entityId, source.id),
      eq(activityLog.action, "business_finance.resend_requested"),
      eq(activityLog.actorType, "user"),
    ))
    .orderBy(desc(activityLog.createdAt))
    .limit(BUSINESS_RETURNS_REREAD_REQUESTS);
  return rows.flatMap((row) => {
    const from = row.details?.from;
    if (!isBusinessDay(from)) return [];
    const requestedAt = row.details?.requestedAt;
    const parsed = typeof requestedAt === "string" ? Date.parse(requestedAt) : Number.NaN;
    return [{ from, at: Number.isFinite(parsed) ? new Date(parsed) : row.createdAt }];
  });
}

/** A cohort batch replaces nothing: its rows are upserted, never zeroed (§6.6.4). */
export const BUSINESS_RETURNS_COHORT_REPLACES: BusinessIngestReplaces = { ledger: false, measures: [] };
/**
 * A funnel batch replaces the funnel's metrics on its install days, and nothing else. Fork (finance) plan 2026-12-04 Faz 1:
 * the trial step's billing and grace exits are the funnel's too (written only when Adapty lists them, zeroed otherwise).
 */
export const BUSINESS_RETURNS_FUNNEL_REPLACES: BusinessIngestReplaces = {
  ledger: false,
  measures: ["trials_started_by_install", "new_paid_by_install", "installs", "trial_billing_exits_by_install", "trial_grace_exits_by_install"],
};

/**
 * Phase-2 integration, decision 2: a screen batch replaces the screen revenue rows of the screens it read, on its days, and
 * nothing else; another screen's rows of the same days stay (each read writes every day of its range, 0 kept).
 */
export function businessReturnsScreenReplaces(screenKeys: readonly string[]): BusinessIngestReplaces {
  return { ledger: false, measures: ["screen_revenue_net", "screen_revenue_gross"], campaignKeys: [...screenKeys] };
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

/**
 * The campaigns an Adapty source reads returns for (see the file comment); a source without a product reads none.
 * `lastSeenDay` before the look-back minus the attribution window drops a campaign that can no longer matter.
 */
export async function loadBusinessReturnsCampaigns(
  db: Db | DbTransaction,
  source: Pick<SourceRow, "companyId" | "projectId">,
  input: {
    asOfDay: BusinessDay;
    oldestDay?: BusinessDay | null;
    reader: Pick<BusinessPullReturnsReader, "readableCampaignKey">;
    /** Fork (finance) phase 3: the long-term reads look back to the writer's floor (default: the 120-day look-back). */
    lookbackDays?: number;
  },
): Promise<BusinessReturnsCampaign[]> {
  if (source.projectId === null) return [];
  const rows = await db
    .select({
      id: businessCampaigns.id,
      externalId: businessCampaigns.externalId,
      attributionKey: businessCampaigns.attributionKey,
      projectId: businessCampaigns.projectId,
      channel: businessCampaigns.channel,
      firstSeenDay: businessCampaigns.firstSeenDay,
      lastSeenDay: businessCampaigns.lastSeenDay,
    })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, source.companyId), eq(businessCampaigns.kind, "ad_campaign")));
  // The writer links an attribution value company-wide (§6.6.6), so a value two campaigns share links neither.
  const keyCount = new Map<string, number>();
  for (const row of rows) {
    const key = row.attributionKey ?? row.externalId;
    keyCount.set(key, (keyCount.get(key) ?? 0) + 1);
  }
  const stillUseful = addDays(businessReturnsRanges(input).from, -BUSINESS_FUNNEL_ATTRIBUTION_DAYS);
  const campaigns: BusinessReturnsCampaign[] = [];
  for (const row of rows) {
    const key = row.attributionKey ?? row.externalId;
    if (row.projectId !== source.projectId) continue;
    if (row.channel !== ATTRIBUTED_CHANNEL && row.attributionKey === null) continue;
    if (keyCount.get(key) !== 1 || !input.reader.readableCampaignKey(key)) continue;
    if (!row.firstSeenDay || !row.lastSeenDay || row.lastSeenDay < stillUseful) continue;
    campaigns.push({ campaignId: row.id, key, firstSeenDay: row.firstSeenDay, lastSeenDay: row.lastSeenDay });
  }
  return campaigns;
}

/**
 * Phase-2 integration, decision 2: the Adapty screens of this source that a Paperclip campaign's money settings name
 * (`roadmap_item_id` set, the item a campaign of this company), with the campaign's days: its start date, and its target
 * date or else the day it was completed (in the finance time zone), as the campaign money view reads them (§4.9), and
 * the screen row's last mapping change (`mapped_at`; review 2, decision D: a corrected filter re-reads its days).
 */
export async function loadBusinessReturnsScreens(
  db: Db | DbTransaction,
  source: Pick<SourceRow, "id" | "companyId">,
  timeZone: string = BUSINESS_FINANCE_DEFAULT_TIME_ZONE,
): Promise<LoadedReturnsScreen[]> {
  const rows = await db
    .select({
      screenId: businessCampaigns.id,
      key: businessCampaigns.externalId,
      filter: businessCampaigns.screenFilter,
      mappedAt: businessCampaigns.mappedAt,
      startDate: roadmapItems.startDate,
      targetDate: roadmapItems.targetDate,
      completedAt: roadmapItems.completedAt,
    })
    .from(businessCampaigns)
    .innerJoin(
      roadmapItems,
      and(eq(roadmapItems.id, businessCampaigns.roadmapItemId), eq(roadmapItems.companyId, businessCampaigns.companyId), eq(roadmapItems.kind, "campaign")),
    )
    .where(and(
      eq(businessCampaigns.companyId, source.companyId),
      eq(businessCampaigns.sourceId, source.id),
      eq(businessCampaigns.kind, "adapty_screen"),
      isNotNull(businessCampaigns.roadmapItemId),
    ));
  return rows
    .filter((row) => row.filter !== null)
    .map((row) => ({
      screenId: row.screenId,
      key: row.key,
      filter: row.filter as BusinessScreenFilter,
      startDay: row.startDate ?? null,
      endDay: row.targetDate ?? (row.completedAt ? localDay(row.completedAt, timeZone) : null),
      mappedAt: row.mappedAt ?? null,
    }));
}

/**
 * The screen reads of the day (`businessScreenReturnsPlan`), with the older days each screen holds from this source and
 * read after its last mapping change and after every re-pull that reaches them (review 2, decision D): a day read under
 * an earlier filter, or before the owner's re-pull, is read again. A screen of a campaign without a start date reads its
 * older days again from the oldest one it holds (`heldFrom`).
 */
async function loadScreenPlan(
  db: Db | DbTransaction,
  source: Pick<SourceRow, "id" | "companyId">,
  input: { asOfDay: BusinessDay; oldestDay?: BusinessDay | null; timeZone?: string; requests: readonly BusinessReturnsRereadRequest[] },
): Promise<ReturnType<typeof businessScreenReturnsPlan> & { mappedAtByKey: Map<string, Date | null> }> {
  const screens = await loadBusinessReturnsScreens(db, source, input.timeZone);
  const mappedAtByKey = new Map(screens.map((screen) => [screen.key, screen.mappedAt] as const));
  const screenDaysRead = new Map<string, Set<BusinessDay>>();
  const heldFrom = new Map<string, BusinessDay>();
  const backfillTo = addDays(input.asOfDay, -BUSINESS_SCREEN_REREAD_DAYS);
  const older = screens.filter((screen) => screen.startDay === null || screen.startDay <= backfillTo);
  if (older.length > 0) {
    const starts = older.map((screen) => screen.startDay).filter((day): day is BusinessDay => day !== null);
    const floor = input.oldestDay ?? (starts.length > 0 && starts.length === older.length ? starts.reduce((a, b) => (a < b ? a : b)) : null);
    const mappedAt = new Map(older.map((screen) => [screen.screenId, screen.mappedAt] as const));
    for (const part of chunks(older.map((screen) => screen.screenId), ID_CHUNK)) {
      const markers = await db
        .select({ screenId: businessMeasures.businessCampaignId, day: businessMeasures.day, readAt: businessMeasures.updatedAt })
        .from(businessMeasures)
        .where(and(
          eq(businessMeasures.companyId, source.companyId),
          eq(businessMeasures.sourceId, source.id),
          eq(businessMeasures.metric, "screen_revenue_net"),
          inArray(businessMeasures.businessCampaignId, part),
          floor === null ? undefined : gte(businessMeasures.day, floor),
          lte(businessMeasures.day, backfillTo),
        ));
      for (const marker of markers) {
        if (marker.screenId === null) continue;
        const first = heldFrom.get(marker.screenId);
        if (first === undefined || marker.day < first) heldFrom.set(marker.screenId, marker.day);
        const after = businessReturnsReadAfter(input.requests, marker.day, { floor: mappedAt.get(marker.screenId) ?? null });
        if (after !== null && marker.readAt.getTime() < after) continue;
        const days = screenDaysRead.get(marker.screenId) ?? new Set<BusinessDay>();
        days.add(marker.day);
        screenDaysRead.set(marker.screenId, days);
      }
    }
  }
  const planned: BusinessReturnsScreen[] = screens.map((screen) =>
    screen.startDay === null ? { ...screen, heldFrom: heldFrom.get(screen.screenId) ?? null } : screen);
  return {
    ...businessScreenReturnsPlan({ asOfDay: input.asOfDay, screens: planned, screenDaysRead, oldestDay: input.oldestDay }),
    mappedAtByKey,
  };
}

/** The day's returns reads in claim order, and when a read made earlier today is due again (review 2, decision D). */
export interface BusinessReturnsDayPlan {
  items: BusinessReturnsItem[];
  /**
   * The instant a read of the item made earlier today must be made again after (an owner's re-pull that reaches its days,
   * a screen's new mapping: `businessReturnsItemReadAfter`); null = a read made today stands. The progress uses it.
   */
  readSince(item: BusinessReturnsItem): number | null;
}

/**
 * The day's returns reads of a source, in claim order: the screens' re-reads (phase-2 integration, decision 2: they keep
 * the campaign money view's delivered days filled), then the campaigns' reads (`businessReturnsPlan`, from the markers of
 * the install days the source already holds: a day-60 cohort row per campaign and day, zero rows included, and the
 * funnel's `installs` row per day), then the screens' older days. A provider without a screen read reads no screens.
 * Review 2, decision D: a marker read before an owner's re-pull that reaches its day does not count, so the re-pull
 * re-reads the cohorts of install days from its day − 60, the funnel and the screens from its day; `readSince` makes the
 * day's recent re-reads that this process already made run again after such a request (or a screen's new mapping).
 */
export async function loadBusinessReturnsItems(
  db: Db | DbTransaction,
  source: Pick<SourceRow, "id" | "companyId" | "projectId">,
  input: {
    asOfDay: BusinessDay;
    oldestDay?: BusinessDay | null;
    /** The finance time zone (a completed campaign's last day); the default zone when absent. */
    timeZone?: string;
    reader: Pick<BusinessPullReturnsReader, "readableCampaignKey" | "screenRevenue" | "appCohorts" | "insight">;
  },
): Promise<BusinessReturnsDayPlan> {
  const requests = await loadBusinessReturnsRereads(db, source);
  const screens = input.reader.screenRevenue
    ? await loadScreenPlan(db, source, { ...input, requests })
    : { rereads: [], backfill: [], mappedAtByKey: new Map<string, Date | null>() };
  // Fork (finance) phase 3: the long-term reads come last (`pull-long-term.ts`), only for a provider that has them.
  const longTerm = input.reader.appCohorts ? await loadLongTermReturnsItems(db, source, { ...input, requests }) : [];
  // Fork (finance) plan 2026-12-04 Faz 1: the insight reads after them (`pull-insights.ts`), only for a provider that has them.
  const insights = input.reader.insight ? await loadBusinessInsightItems(db, source, { asOfDay: input.asOfDay }) : [];
  return {
    items: [...screens.rereads, ...(await loadCampaignReturnsItems(db, source, { ...input, requests })), ...screens.backfill, ...longTerm, ...insights],
    readSince: (item) => businessReturnsItemReadAfter(requests, item, screens.mappedAtByKey),
  };
}

/**
 * Fork (finance) phase 3: the day's long-term reads (`loadBusinessLongTermItems`) for the campaigns the phase-2 reads use,
 * over the long range: from the long-term floor (the batch writer's oldest day plus a margin) instead of the 120-day
 * look-back, so a campaign that stopped months ago still gets its 180-, 270- and 365-day values.
 */
async function loadLongTermReturnsItems(
  db: Db | DbTransaction,
  source: Pick<SourceRow, "id" | "companyId" | "projectId">,
  input: {
    asOfDay: BusinessDay;
    oldestDay?: BusinessDay | null;
    reader: Pick<BusinessPullReturnsReader, "readableCampaignKey" | "appCohorts">;
    requests: readonly BusinessReturnsRereadRequest[];
  },
): Promise<BusinessReturnsItem[]> {
  const floor = businessLongTermFloor(input);
  if (floor > input.asOfDay) return [];
  const campaigns = await loadBusinessReturnsCampaigns(db, source, {
    asOfDay: input.asOfDay,
    oldestDay: floor,
    reader: input.reader,
    lookbackDays: dayDiff(input.asOfDay, floor) + 1,
  });
  return loadBusinessLongTermItems(db, source, { asOfDay: input.asOfDay, floor, reader: input.reader, campaigns, requests: input.requests });
}

/** The campaigns' reads of the day (`businessReturnsPlan`); none without a campaign. */
async function loadCampaignReturnsItems(
  db: Db | DbTransaction,
  source: Pick<SourceRow, "id" | "companyId" | "projectId">,
  input: {
    asOfDay: BusinessDay;
    oldestDay?: BusinessDay | null;
    reader: Pick<BusinessPullReturnsReader, "readableCampaignKey">;
    requests: readonly BusinessReturnsRereadRequest[];
  },
): Promise<BusinessReturnsItem[]> {
  const campaigns = await loadBusinessReturnsCampaigns(db, source, input);
  if (campaigns.length === 0) return [];
  const ranges = businessReturnsRanges(input);
  // A marker counts once it was read after every re-pull that reaches its day (a cohort row holds 60 later days).
  const markerCounts = (day: BusinessDay, readAt: Date, reachDays: number) => {
    const after = businessReturnsReadAfter(input.requests, day, { reachDays });
    return after === null || readAt.getTime() >= after;
  };
  const cohortDaysRead = new Map<string, Set<BusinessDay>>();
  if (ranges.from <= ranges.cohortBackfillTo) {
    for (const part of chunks(campaigns.map((campaign) => campaign.campaignId), ID_CHUNK)) {
      const markers = await db
        .select({
          campaignId: businessCohortReturns.businessCampaignId,
          installDay: businessCohortReturns.installDay,
          readAt: businessCohortReturns.measuredAt,
        })
        .from(businessCohortReturns)
        .where(and(
          eq(businessCohortReturns.companyId, source.companyId),
          eq(businessCohortReturns.sourceId, source.id),
          eq(businessCohortReturns.scope, "campaign"),
          eq(businessCohortReturns.ageDays, LAST_RETURN_AGE),
          gte(businessCohortReturns.installDay, ranges.from),
          lte(businessCohortReturns.installDay, ranges.cohortBackfillTo),
          inArray(businessCohortReturns.businessCampaignId, part),
        ));
      for (const marker of markers) {
        if (marker.campaignId === null || !markerCounts(marker.installDay, marker.readAt, LAST_RETURN_AGE)) continue;
        const days = cohortDaysRead.get(marker.campaignId) ?? new Set<BusinessDay>();
        days.add(marker.installDay);
        cohortDaysRead.set(marker.campaignId, days);
      }
    }
  }
  const funnelDaysRead = new Set<BusinessDay>();
  if (ranges.from <= ranges.funnelBackfillTo) {
    const markers = await db
      .select({ day: businessMeasures.day, readAt: businessMeasures.updatedAt })
      .from(businessMeasures)
      .where(and(
        eq(businessMeasures.companyId, source.companyId),
        eq(businessMeasures.sourceId, source.id),
        eq(businessMeasures.metric, "installs"),
        isNull(businessMeasures.businessCampaignId),
        gte(businessMeasures.day, ranges.from),
        lte(businessMeasures.day, ranges.funnelBackfillTo),
      ));
    for (const marker of markers) if (markerCounts(marker.day, marker.readAt, 0)) funnelDaysRead.add(marker.day);
  }
  return businessReturnsPlan({ asOfDay: input.asOfDay, campaigns, cohortDaysRead, funnelDaysRead, oldestDay: input.oldestDay });
}

// ---------------------------------------------------------------------------
// Progress of a day's reads across the passes of one process
// ---------------------------------------------------------------------------

export interface BusinessReturnsProgress {
  /**
   * The day's reads this process has not written yet, in plan order, those that failed today last. Review 2, decision
   * D: a read written before `readSince(item)` (an owner's later re-pull of its days, a screen's new mapping) is due again.
   */
  pending(
    sourceId: string,
    asOfDay: BusinessDay,
    items: readonly BusinessReturnsItem[],
    readSince?: (item: BusinessReturnsItem) => number | null,
  ): BusinessReturnsItem[];
  /**
   * A claim's outcome: the reads it wrote (`done`, at `at`: the claim's start, epoch milliseconds; 0 when absent), and the
   * read that failed or whose batch was refused (`failed`).
   */
  record(sourceId: string, asOfDay: BusinessDay, outcome: { done: readonly string[]; failed: readonly string[]; at?: number }): void;
}

export function createBusinessReturnsProgress(): BusinessReturnsProgress {
  const bySource = new Map<string, { asOfDay: BusinessDay; done: Map<string, number>; failed: Set<string> }>();
  return {
    pending(sourceId, asOfDay, items, readSince) {
      const entry = bySource.get(sourceId);
      if (!entry || entry.asOfDay !== asOfDay) return [...items];
      const done = (item: BusinessReturnsItem) => {
        const at = entry.done.get(businessReturnsItemKey(item));
        if (at === undefined) return false;
        const since = readSince?.(item) ?? null;
        return since === null || at >= since;
      };
      const open = items.filter((item) => !done(item));
      const retry = (item: BusinessReturnsItem) => entry.failed.has(businessReturnsItemKey(item));
      // Fork (finance) plan 2026-12-04 Faz 1: the insight reads stay behind every returns read, a failed one included.
      const insight = (item: BusinessReturnsItem) => item.kind === "insight";
      return [
        ...open.filter((item) => !insight(item) && !retry(item)),
        ...open.filter((item) => !insight(item) && retry(item)),
        ...open.filter((item) => insight(item) && !retry(item)),
        ...open.filter((item) => insight(item) && retry(item)),
      ];
    },
    record(sourceId, asOfDay, outcome) {
      let entry = bySource.get(sourceId);
      if (!entry || entry.asOfDay !== asOfDay) {
        entry = { asOfDay, done: new Map(), failed: new Set() };
        bySource.set(sourceId, entry);
      }
      const at = outcome.at ?? 0;
      for (const key of outcome.done) {
        entry.done.set(key, at);
        entry.failed.delete(key);
      }
      // A read planned again (after a re-pull) that failed now is not done, whatever an earlier read of today wrote.
      for (const key of outcome.failed) {
        entry.done.delete(key);
        entry.failed.add(key);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// The reads of a claim → batches for the batch writer
// ---------------------------------------------------------------------------

export interface BusinessReturnsRead {
  item: BusinessReturnsItem;
  cohorts?: NormalizedBusinessBatch["cohorts"];
  /** A funnel read's install-day counts, or a screen read's revenue rows. */
  measures?: NormalizedBusinessBatch["measures"];
  /** Fork (finance) plan 2026-12-04 Faz 1: an insight read's rows (the insight writer's, never a batch's). */
  insights?: BusinessInsightRows;
}

export interface BusinessReturnsBatch {
  batch: NormalizedBusinessBatch;
  replaces: BusinessIngestReplaces;
  /** The reads whose rows the batch carries: a refused batch sends them back to the day's list (retried last). */
  itemKeys: string[];
  /**
   * Phase-3 integration, decision 2: a batch of long-term reads; the writer's refusal of it is recorded for the long-term
   * view only and never fails the claim (`pull-service.ts`).
   */
  longTerm?: true;
}

function emptyBatch(batchKey: string, window: { from: BusinessDay; to: BusinessDay }): NormalizedBusinessBatch {
  return { batchKey, window, currency: "USD", providerTimeZone: null, ledger: [], measures: [], campaigns: [], cohorts: [] };
}

/**
 * The batches of a claim's returns reads. Cohort rows go into batches of at most `cohortRows` rows that replace nothing;
 * their `cohortWindow` spans the reads' install ranges, and their `window` is the newest install day (a cohort batch
 * carries no daily row, so the window only keeps the writer's bookkeeping inside the days the claim read). The funnel
 * rows of each run of consecutive install days (at most 31) form one batch that replaces the funnel's metrics on
 * exactly those days, so a campaign Adapty no longer lists for a day reads as zero (§6.6.4).
 */
export function businessReturnsBatches(sourceId: string, attemptAt: Date, reads: readonly BusinessReturnsRead[]): BusinessReturnsBatch[] {
  const stamp = attemptAt.toISOString();
  const batches: BusinessReturnsBatch[] = [];
  let cohortBatches = 0;
  let group: { rows: NormalizedBusinessBatch["cohorts"]; keys: string[]; from: BusinessDay; to: BusinessDay } | null = null;
  const flush = () => {
    if (group && group.rows.length > 0) {
      cohortBatches += 1;
      batches.push({
        batch: {
          ...emptyBatch(`pull:${sourceId}:cohorts${cohortBatches}:${group.from}:${group.to}:${stamp}`, { from: group.to, to: group.to }),
          cohorts: group.rows,
          cohortWindow: { from: group.from, to: group.to },
        },
        replaces: BUSINESS_RETURNS_COHORT_REPLACES,
        itemKeys: group.keys,
      });
    }
    group = null;
  };
  for (const read of reads) {
    // Fork (finance) phase 3: a long-term read (`ages`) goes into its month's batch below.
    if (read.item.kind !== "cohort" || read.item.ages) continue;
    const rows = read.cohorts ?? [];
    if (group && group.rows.length + rows.length > BUSINESS_INGEST_LIMITS.cohortRows) flush();
    const current: { rows: NormalizedBusinessBatch["cohorts"]; keys: string[]; from: BusinessDay; to: BusinessDay } =
      group ?? { rows: [], keys: [], from: read.item.installFrom, to: read.item.installTo };
    current.rows.push(...rows);
    current.keys.push(businessReturnsItemKey(read.item));
    if (read.item.installFrom < current.from) current.from = read.item.installFrom;
    if (read.item.installTo > current.to) current.to = read.item.installTo;
    group = current;
  }
  flush();

  const funnelByDay = new Map<BusinessDay, BusinessReturnsRead>();
  for (const read of reads) if (read.item.kind === "funnel") funnelByDay.set(read.item.installDay, read);
  for (const run of businessDayRuns([...funnelByDay.keys()])) {
    const measures: NormalizedBusinessBatch["measures"] = [];
    const keys: string[] = [];
    for (let day = run.from; day <= run.to; day = addDays(day, 1)) {
      const read = funnelByDay.get(day);
      if (!read) continue;
      measures.push(...(read.measures ?? []));
      keys.push(businessReturnsItemKey(read.item));
    }
    batches.push({
      batch: { ...emptyBatch(`pull:${sourceId}:funnel:${run.from}:${run.to}:${stamp}`, run), measures },
      replaces: BUSINESS_RETURNS_FUNNEL_REPLACES,
      itemKeys: keys,
    });
  }

  // Phase-2 integration, decision 2: the screen reads of one day range form one batch, scoped to the screens read.
  const screenRanges = new Map<string, { from: BusinessDay; to: BusinessDay; screenKeys: string[]; measures: NormalizedBusinessBatch["measures"]; keys: string[] }>();
  for (const read of reads) {
    if (read.item.kind !== "screen") continue;
    const rangeKey = `${read.item.from}|${read.item.to}`;
    const range = screenRanges.get(rangeKey) ?? { from: read.item.from, to: read.item.to, screenKeys: [], measures: [], keys: [] };
    range.screenKeys.push(read.item.screenKey);
    range.measures.push(...(read.measures ?? []));
    range.keys.push(businessReturnsItemKey(read.item));
    screenRanges.set(rangeKey, range);
  }
  for (const range of screenRanges.values()) {
    batches.push({
      batch: { ...emptyBatch(`pull:${sourceId}:screens:${range.from}:${range.to}:${stamp}`, { from: range.from, to: range.to }), measures: range.measures },
      replaces: businessReturnsScreenReplaces(range.screenKeys),
      itemKeys: range.keys,
    });
  }
  batches.push(...longTermBatches(sourceId, stamp, reads));
  return batches;
}

/**
 * Fork (finance) phase 3: the long-term reads' cohort rows (a campaign's long ages, the app's scope `all` cohorts) in
 * batches of one install month each (a long-term read never spans two months, `pull-long-term.ts`), at most `cohortRows`
 * rows a batch, replacing nothing, so the writer compares a batch with one month of the source's cohort rows only.
 */
function longTermBatches(sourceId: string, stamp: string, reads: readonly BusinessReturnsRead[]): BusinessReturnsBatch[] {
  type Group = { rows: NormalizedBusinessBatch["cohorts"]; keys: string[]; from: BusinessDay; to: BusinessDay };
  const byMonth = new Map<string, Group[]>();
  for (const read of reads) {
    const item = read.item;
    if (item.kind !== "cohort" || !item.ages) continue;
    const rows = read.cohorts ?? [];
    const groups = byMonth.get(item.installFrom.slice(0, 7)) ?? [];
    let group = groups[groups.length - 1];
    if (!group || group.rows.length + rows.length > BUSINESS_INGEST_LIMITS.cohortRows) {
      group = { rows: [], keys: [], from: item.installFrom, to: item.installTo };
      groups.push(group);
      byMonth.set(item.installFrom.slice(0, 7), groups);
    }
    group.rows.push(...rows);
    group.keys.push(businessReturnsItemKey(item));
    if (item.installFrom < group.from) group.from = item.installFrom;
    if (item.installTo > group.to) group.to = item.installTo;
  }
  const batches: BusinessReturnsBatch[] = [];
  for (const group of [...byMonth.values()].flat()) {
    if (group.rows.length === 0) continue;
    batches.push({
      batch: {
        ...emptyBatch(`pull:${sourceId}:long${batches.length + 1}:${group.from}:${group.to}:${stamp}`, { from: group.to, to: group.to }),
        cohorts: group.rows,
        cohortWindow: { from: group.from, to: group.to },
      },
      replaces: BUSINESS_RETURNS_COHORT_REPLACES,
      itemKeys: group.keys,
      longTerm: true,
    });
  }
  return batches;
}
