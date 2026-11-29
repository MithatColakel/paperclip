/**
 * Fork (finance) phase 2: which ad campaign or Adapty screen a row of an Adapty source belongs to (doc/business-finance.md
 * §6.6.6; decision 3 of the phase-2 integration, 2026-11-29).
 *
 * An Adapty row names its ad campaign by Adapty's `attribution_campaign` value, which only its dedupe key keeps (cohorts
 * `src:<source>:c:campaign:<key>:<installDay>:<age>`, the funnel's install-day counts `src:<source>:m:<day>:<metric>:<key>:-:-`).
 * The rule: such a row belongs to the one ad campaign of the company whose `attribution_key`, else external id, is that
 * value; a value that no campaign or two campaigns hold links none (`resolveAttributedCampaigns`). The batch writer applies
 * it to every row it writes, and `reconcileBusinessAttributionKeys` applies it to rows already written whenever the holder
 * of a value may have changed: when the writer creates an ad campaign, and when `PATCH /campaigns/:id` maps a campaign or
 * changes its attribution key, in that transaction. So rows written before their campaign existed join it, and after a
 * key change the rows written under the old key leave the campaign for every install day (they stay, unlinked, for a
 * campaign that takes that value later), so no install day counts twice in a campaign's curve, funnel or paid subscribers;
 * the next pull reads the campaign's days again under the new key (re-reads, and the backfill, whose markers are the
 * campaign's own day-60 rows).
 *
 * A screen revenue row (`screen_revenue_net` / `_gross`) belongs to the source's own `adapty_screen` row with the same
 * external id (`resolveSourceScreens`), never to an ad campaign. Every query filters by `company_id` (H5).
 */
import { and, asc, eq, inArray, like, or, sql } from "drizzle-orm";
import { businessCampaigns, businessCohortReturns, businessDataSources, businessMeasures, type Db } from "@paperclipai/db";
import { BUSINESS_SOURCE_PROVIDES, type BusinessSourceProvision, type BusinessSourceService } from "@paperclipai/shared";
import { lockBusinessSourceForIngest } from "./source-lock.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type LinkDb = Db | DbTransaction;

/** The campaign (or screen) a row links to; `id` null = no campaign (unknown or ambiguous value). */
export interface BusinessCampaignLink {
  id: string | null;
  projectId: string | null;
  /** The campaign's own area mapping (ad campaigns); the batch writer uses it only while that area is live. */
  areaId: string | null;
}

/** The funnel's install-day counts: the measures that name an ad campaign by its attribution value. */
export const BUSINESS_ATTRIBUTED_MEASURE_METRICS = ["trials_started_by_install", "new_paid_by_install"] as const;
/** The measures that name an Adapty screen of their own source (campaign money, §4.9). */
export const BUSINESS_SCREEN_MEASURE_METRICS = ["screen_revenue_net", "screen_revenue_gross"] as const;
const SCREEN_METRICS: ReadonlySet<string> = new Set(BUSINESS_SCREEN_MEASURE_METRICS);

/** True for `screen_revenue_net` / `screen_revenue_gross`. */
export function isBusinessScreenMetric(metric: string): boolean {
  return SCREEN_METRICS.has(metric);
}

/** The batch writer's id pattern (§6.6.5): every key this file looks for. */
const EXTERNAL_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const COHORT_KEY = /^src:[^:]+:c:campaign:(.+):\d{4}-\d{2}-\d{2}:\d+$/;
const MEASURE_KEY = /^src:[^:]+:m:\d{4}-\d{2}-\d{2}:[a-z_]+:(.+):(?:[A-Z]{2}|-):(?:ad|organic|unknown|-)$/;
const ID_CHUNK = 1000;
const KEY_CHUNK = 50;

function chunked<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

/** The attribution value in a campaign cohort row's dedupe key (§6.6.5), or null for another key. */
export function cohortRowCampaignKey(dedupeKey: string): string | null {
  return COHORT_KEY.exec(dedupeKey)?.[1] ?? null;
}

/** The campaign (or screen) id in a measure row's dedupe key (§6.6.5), or null when it names none (`-`). */
export function measureRowCampaignKey(dedupeKey: string): string | null {
  const key = MEASURE_KEY.exec(dedupeKey)?.[1] ?? null;
  return key === "-" ? null : key;
}

/** A LIKE pattern part for a key: the id pattern allows `_`, LIKE's one-character wildcard, so it is escaped. */
function likeText(key: string): string {
  return key.replace(/_/g, "\\_");
}

/** Services whose rows name ad campaigns by Adapty's attribution value (they write no campaigns of their own). */
const ATTRIBUTION_SERVICES = (Object.entries(BUSINESS_SOURCE_PROVIDES) as Array<[BusinessSourceService, BusinessSourceProvision]>)
  .filter(([, provision]) => !provision.campaigns && provision.measures.includes("new_paid_by_install"))
  .map(([service]) => service);

/**
 * Ad campaigns of the company by attribution value (`attribution_key`, else the external id), never created here. A value
 * two campaigns share is ambiguous: its link has no campaign, so the row is kept and linked to none.
 */
export async function resolveAttributedCampaigns(tx: LinkDb, companyId: string, keys: readonly string[]): Promise<Map<string, BusinessCampaignLink>> {
  const links = new Map<string, BusinessCampaignLink>();
  if (keys.length === 0) return links;
  const matchKey = sql<string>`coalesce(${businessCampaigns.attributionKey}, ${businessCampaigns.externalId})`;
  const counts = new Map<string, number>();
  for (const part of chunked(Array.from(new Set(keys)), ID_CHUNK)) {
    const rows = await tx
      .select({ id: businessCampaigns.id, projectId: businessCampaigns.projectId, areaId: businessCampaigns.areaId, key: matchKey })
      .from(businessCampaigns)
      .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.kind, "ad_campaign"), inArray(matchKey, part)));
    for (const row of rows) {
      counts.set(row.key, (counts.get(row.key) ?? 0) + 1);
      links.set(row.key, { id: row.id, projectId: row.projectId, areaId: row.areaId });
    }
  }
  for (const [key, count] of counts) if (count > 1) links.set(key, { id: null, projectId: null, areaId: null });
  return links;
}

/** The source's own Adapty screens by external id (the campaign money settings create them, §2.3.4). */
export async function resolveSourceScreens(
  tx: LinkDb,
  source: { id: string; companyId: string },
  externalIds: readonly string[],
): Promise<Map<string, BusinessCampaignLink>> {
  const links = new Map<string, BusinessCampaignLink>();
  for (const part of chunked(Array.from(new Set(externalIds)), ID_CHUNK)) {
    const rows = await tx
      .select({ id: businessCampaigns.id, externalId: businessCampaigns.externalId, projectId: businessCampaigns.projectId })
      .from(businessCampaigns)
      .where(and(
        eq(businessCampaigns.companyId, source.companyId),
        eq(businessCampaigns.sourceId, source.id),
        eq(businessCampaigns.kind, "adapty_screen"),
        inArray(businessCampaigns.externalId, part),
      ));
    for (const row of rows) links.set(row.externalId, { id: row.id, projectId: row.projectId, areaId: null });
  }
  return links;
}

export interface BusinessAttributionReconcileResult {
  /** Cohort rows and funnel measure rows whose campaign changed. */
  cohorts: number;
  measures: number;
}

/**
 * The batch writer's lock of every source of the company whose rows name ad campaigns by attribution value (Adapty),
 * taken in id order; returns those sources. One lock order for every writer of these rows (phase-2 review #7,
 * 2026-11-29): advisory locks first, the company's area lock, then an ad source's own lock, then these in id order, and
 * only then row locks, in modes that never wait for the foreign-key checks of a batch writer's inserts (`FOR KEY SHARE`):
 * `FOR SHARE` on an area row, `FOR NO KEY UPDATE` on a campaign row. The Adapty writer holds only its own source's lock
 * while it writes rows that reference campaigns; `PATCH /campaigns` takes these locks before it locks the campaign row.
 */
export async function lockBusinessAttributionSources(tx: LinkDb, companyId: string): Promise<Array<{ id: string; projectId: string | null }>> {
  if (ATTRIBUTION_SERVICES.length === 0) return [];
  const sources = await tx
    .select({ id: businessDataSources.id, projectId: businessDataSources.projectId })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), inArray(businessDataSources.service, ATTRIBUTION_SERVICES)))
    .orderBy(asc(businessDataSources.id));
  for (const source of sources) await lockBusinessSourceForIngest(tx, source.id);
  return sources;
}

/**
 * Applies the rule of the file comment to every cohort and funnel row of the company's Adapty sources that carries one of
 * `keys`: a row whose campaign is not the value's holder now gets it (a campaign, or none). Callers pass the values whose
 * holder may have changed (a created campaign's external id; a campaign's old and new attribution value) and run it in
 * the transaction that changed them, after the change. It takes the batch writer's lock of each Adapty source first, in
 * id order (`lockBusinessAttributionSources`; the caller may already hold them, and may hold an ad source's lock, which
 * comes before them in the one lock order), so a batch writing such rows finishes before and a later batch resolves the
 * new holder itself. Rows are updated in place (`revision + 1`), never deleted; a measure's product follows its
 * campaign, else its source.
 */
export async function reconcileBusinessAttributionKeys(
  tx: LinkDb,
  input: { companyId: string; keys: Iterable<string | null | undefined>; now: Date },
): Promise<BusinessAttributionReconcileResult> {
  const { companyId, now } = input;
  const result: BusinessAttributionReconcileResult = { cohorts: 0, measures: 0 };
  const keys = [...new Set([...input.keys].filter((key): key is string => typeof key === "string" && EXTERNAL_ID_PATTERN.test(key)))];
  if (keys.length === 0 || ATTRIBUTION_SERVICES.length === 0) return result;
  const sources = await lockBusinessAttributionSources(tx, companyId);
  if (sources.length === 0) return result;
  const sourceIds = sources.map((source) => source.id);
  const sourceProject = new Map(sources.map((source) => [source.id, source.projectId] as const));
  const holders = await resolveAttributedCampaigns(tx, companyId, keys);
  const wanted = new Set(keys);

  for (const part of chunked(keys, KEY_CHUNK)) {
    // Cohort rows: grouped by their new campaign, one update per group.
    const cohortRows = await tx
      .select({ id: businessCohortReturns.id, dedupeKey: businessCohortReturns.dedupeKey, campaignId: businessCohortReturns.businessCampaignId })
      .from(businessCohortReturns)
      .where(and(
        eq(businessCohortReturns.companyId, companyId),
        inArray(businessCohortReturns.sourceId, sourceIds),
        eq(businessCohortReturns.scope, "campaign"),
        or(...part.map((key) => like(businessCohortReturns.dedupeKey, `src:%:c:campaign:${likeText(key)}:%`))),
      ));
    const cohortMoves = new Map<string, { target: string | null; ids: string[] }>();
    for (const row of cohortRows) {
      const key = cohortRowCampaignKey(row.dedupeKey);
      if (key === null || !wanted.has(key)) continue; // a pattern match whose key only starts with the value
      const target = holders.get(key)?.id ?? null;
      if (row.campaignId === target) continue;
      const group = cohortMoves.get(target ?? "") ?? { target, ids: [] };
      group.ids.push(row.id);
      cohortMoves.set(target ?? "", group);
    }
    for (const { target, ids } of cohortMoves.values()) {
      for (const idPart of chunked(ids, ID_CHUNK)) {
        await tx
          .update(businessCohortReturns)
          .set({ businessCampaignId: target, revision: sql`${businessCohortReturns.revision} + 1`, updatedAt: now })
          .where(and(eq(businessCohortReturns.companyId, companyId), inArray(businessCohortReturns.id, idPart)));
        result.cohorts += idPart.length;
      }
    }

    // The funnel's install-day counts: the same rule; the product follows the campaign, else the source.
    const measureRows = await tx
      .select({
        id: businessMeasures.id,
        dedupeKey: businessMeasures.dedupeKey,
        campaignId: businessMeasures.businessCampaignId,
        sourceId: businessMeasures.sourceId,
      })
      .from(businessMeasures)
      .where(and(
        eq(businessMeasures.companyId, companyId),
        inArray(businessMeasures.sourceId, sourceIds),
        inArray(businessMeasures.metric, [...BUSINESS_ATTRIBUTED_MEASURE_METRICS]),
        or(...part.map((key) => like(businessMeasures.dedupeKey, `src:%:${likeText(key)}:%`))),
      ));
    const measureMoves = new Map<string, { target: string | null; projectId: string | null; ids: string[] }>();
    for (const row of measureRows) {
      const key = measureRowCampaignKey(row.dedupeKey);
      if (key === null || !wanted.has(key)) continue;
      const holder = holders.get(key);
      const target = holder?.id ?? null;
      if (row.campaignId === target) continue;
      const projectId = target !== null && holder?.projectId ? holder.projectId : sourceProject.get(row.sourceId ?? "") ?? null;
      const groupKey = `${target ?? ""}|${projectId ?? ""}`;
      const group = measureMoves.get(groupKey) ?? { target, projectId, ids: [] };
      group.ids.push(row.id);
      measureMoves.set(groupKey, group);
    }
    for (const { target, projectId, ids } of measureMoves.values()) {
      for (const idPart of chunked(ids, ID_CHUNK)) {
        await tx
          .update(businessMeasures)
          .set({ businessCampaignId: target, projectId, revision: sql`${businessMeasures.revision} + 1`, updatedAt: now })
          .where(and(eq(businessMeasures.companyId, companyId), inArray(businessMeasures.id, idPart)));
        result.measures += idPart.length;
      }
    }
  }
  return result;
}
