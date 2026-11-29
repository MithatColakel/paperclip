/**
 * Fork (finance): the default area of ad spend that arrived before its area (decision B of the phase-1b review,
 * 2026-11-29; doc/business-finance.md §6.6.6, §6.3.1, §6.3.5).
 *
 * The batch writer gives a new ad-spend row the area of its campaign, else the single live area of its channel and
 * product (`defaultAreas` in `ingest.ts`), and never sets it later. A row written while no such area existed (Finance
 * switched on before the template, a new product's source connected before its area) stayed "Alana bağlı değil", and
 * Bütçe undercounted the area's spend, forecast, warning and overrun card. Two rules close that gap over one set of rows:
 *
 * - `attachUnassignedAdSpend` (write): when an area is created (`POST /areas`, the template) or its channel or product
 *   changes (`PATCH /areas`), the rows of its channel and product join it in the same transaction. Callers hold the
 *   company's area lock and have run the one-live-area check (decision 5). It takes the batch writer's lock of every
 *   source of the channel first, in id order (the area lock, then the source locks; the batch writer takes a source
 *   lock and never the area lock, so the two cannot deadlock): a batch writing such rows finishes first and its rows
 *   are attached, and a batch that starts later sees the new area.
 * - `loadDefaultAreaSpend` (read): the budget loader also counts the rows of an area's unique live channel and product
 *   (`budgets.ts`), so nothing is undercounted even when a row escaped the attach, and leaves them out of "Alana bağlı
 *   değil".
 *
 * The rows (`unassignedAdSpendConditions`): this company's non-voided `ad_spend` rows without an area, written by a
 * source whose service is the channel's (`BUSINESS_CHANNEL_SOURCE_SERVICES`, so only ad channels take any), whose product
 * is the area's (a null product is a pair of its own, as in the batch writer), whose ad campaign is not mapped to a
 * live area of its own (phase 2's mapping wins while its area is live), in a month that is not closed (a closed month
 * keeps its figures). The rows
 * keep their revision and history: an area is not an amount (§6.6.6).
 */
import { and, asc, eq, gte, inArray, isNull, lte, ne, sql, type SQL } from "drizzle-orm";
import {
  businessAreas,
  businessCampaigns,
  businessDataSources,
  businessLedgerEntries,
  businessMonthCloses,
} from "@paperclipai/db";
import { BUSINESS_CHANNEL_SOURCE_SERVICES, type BusinessDay, type BusinessSourceService } from "@paperclipai/shared";
import { lockBusinessSourceForIngest } from "./ingest.js";
import { lockBusinessMonths } from "./month-locks.js";
import type { FinanceDbExecutor, FinanceTx } from "./sources.js";

/** The source service whose rows an area of `channel` takes by default; null for a channel no source writes. */
function channelService(channel: string): BusinessSourceService | null {
  return (BUSINESS_CHANNEL_SOURCE_SERVICES as Partial<Record<string, BusinessSourceService>>)[channel] ?? null;
}

/**
 * Fork (finance, phase 3 lock-order fix): the batch writer's lock of every source (archived ones too) whose service
 * writes the spend of one of `channels`, in id order; returns those sources. A batch holds its source's lock while its
 * inserts check an area row (`FOR KEY SHARE`), so an area write takes these locks before it locks an area row
 * (`PATCH /areas`), the batch writers' order; the attach below takes them again (advisory locks nest).
 */
export async function lockBusinessChannelSources(
  tx: FinanceTx,
  companyId: string,
  channels: Iterable<string>,
): Promise<Array<{ id: string; service: string }>> {
  const services = [...new Set([...channels].map(channelService).filter((service): service is BusinessSourceService => service !== null))];
  if (services.length === 0) return [];
  const sources = await tx
    .select({ id: businessDataSources.id, service: businessDataSources.service })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), inArray(businessDataSources.service, services)))
    .orderBy(asc(businessDataSources.id));
  for (const source of sources) await lockBusinessSourceForIngest(tx, source.id);
  return sources;
}

function pairKey(service: string, projectId: string | null): string {
  return `${service}|${projectId ?? ""}`;
}

/**
 * SQL over the outer, unaliased `business_ledger_entries` row: the company's live ad spend without an area whose ad
 * campaign has no live area of its own, in a month that is not closed. Callers add the source and product of a pair.
 * Phase-2 integration: a mapping to an archived area counts as none, as in the batch writer and `GET /campaigns`.
 */
function unassignedAdSpendConditions(companyId: string): SQL[] {
  const t = businessLedgerEntries;
  return [
    eq(t.companyId, companyId),
    isNull(t.areaId),
    eq(t.category, "ad_spend"),
    isNull(t.voidedAt),
    sql`not exists (select 1 from ${businessCampaigns} c join ${businessAreas} a on a.id = c.area_id and a.company_id = c.company_id where c.id = ${t.businessCampaignId} and c.company_id = ${t.companyId} and a.status <> 'archived')`,
    sql`not exists (select 1 from ${businessMonthCloses} m where m.company_id = ${t.companyId} and m.state = 'closed' and m.month = to_char(${t.day}, 'YYYY-MM'))`,
  ];
}

/** An area as the attach reads it: the pair it takes rows of. */
export interface BusinessAttachableArea {
  id: string;
  channel: string;
  projectId: string | null;
}

/**
 * Write side: the unassigned ad spend of each area's channel and product joins the area (`area_id`, `updated_at`), in
 * the caller's transaction. Returns how many rows joined each area that took any (areas of a channel no source writes
 * take none and cost no query).
 */
export async function attachUnassignedAdSpend(
  tx: FinanceTx,
  input: { companyId: string; areas: readonly BusinessAttachableArea[]; now: Date },
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const byService = new Map<BusinessSourceService, BusinessAttachableArea[]>();
  for (const area of input.areas) {
    const service = channelService(area.channel);
    if (service) byService.set(service, [...(byService.get(service) ?? []), area]);
  }
  if (byService.size === 0) return counts;
  // Archived sources too: their rows stay company spend.
  const sources = await lockBusinessChannelSources(tx, input.companyId, input.areas.map((area) => area.channel));
  // Fork (finance, phase 3): the month lock (shared) after the source locks, so no month closes under the attach.
  await lockBusinessMonths(tx, input.companyId, "read");
  const t = businessLedgerEntries;
  for (const [service, areas] of byService) {
    const sourceIds = sources.filter((source) => source.service === service).map((source) => source.id);
    if (sourceIds.length === 0) continue;
    for (const area of areas) {
      const attached = await tx
        .update(t)
        .set({ areaId: area.id, updatedAt: input.now })
        .where(
          and(
            ...unassignedAdSpendConditions(input.companyId),
            inArray(t.sourceId, sourceIds),
            area.projectId === null ? isNull(t.projectId) : eq(t.projectId, area.projectId),
          ),
        )
        .returning({ id: t.id });
      if (attached.length > 0) counts.set(area.id, attached.length);
    }
  }
  return counts;
}

/** Unassigned ad spend that belongs to an area by the rule, summed per area, day, ad campaign and roadmap item. */
export interface BusinessDefaultAreaSpendRow {
  areaId: string;
  day: BusinessDay;
  campaignId: string | null;
  roadmapItemId: string | null;
  usdCents: string;
}

/**
 * Read side: the unassigned ad spend of `from`…`to` whose channel and product only one live area holds, with that area.
 * `areaIds` limits the areas returned; whether a pair is unique is still decided over every live area of the company
 * (an archived area never takes rows, and a pair two live areas share stays without an area).
 */
export async function loadDefaultAreaSpend(
  executor: FinanceDbExecutor,
  input: { companyId: string; from: BusinessDay; to: BusinessDay; areaIds?: readonly string[] },
): Promise<BusinessDefaultAreaSpendRow[]> {
  const live = await executor
    .select({ id: businessAreas.id, channel: businessAreas.channel, projectId: businessAreas.projectId })
    .from(businessAreas)
    .where(and(eq(businessAreas.companyId, input.companyId), ne(businessAreas.status, "archived")));
  const byPair = new Map<string, { areaId: string | null; service: BusinessSourceService }>();
  for (const area of live) {
    const service = channelService(area.channel);
    if (!service) continue;
    const key = pairKey(service, area.projectId);
    byPair.set(key, { areaId: byPair.has(key) ? null : area.id, service });
  }
  const wanted = input.areaIds === undefined ? null : new Set(input.areaIds);
  const takes = (areaId: string | null): areaId is string => areaId !== null && (wanted === null || wanted.has(areaId));
  const services = [...new Set([...byPair.values()].filter((pair) => takes(pair.areaId)).map((pair) => pair.service))];
  if (services.length === 0) return [];
  const t = businessLedgerEntries;
  const rows = await executor
    .select({
      service: businessDataSources.service,
      projectId: t.projectId,
      day: t.day,
      campaignId: t.businessCampaignId,
      roadmapItemId: t.roadmapItemId,
      usdCents: sql<string>`sum(${t.usdCents})::text`,
    })
    .from(t)
    .innerJoin(businessDataSources, and(eq(businessDataSources.id, t.sourceId), eq(businessDataSources.companyId, input.companyId)))
    .where(
      and(
        ...unassignedAdSpendConditions(input.companyId),
        inArray(businessDataSources.service, services),
        gte(t.day, input.from),
        lte(t.day, input.to),
      ),
    )
    .groupBy(businessDataSources.service, t.projectId, t.day, t.businessCampaignId, t.roadmapItemId);
  return rows.flatMap((row) => {
    const areaId = byPair.get(pairKey(row.service, row.projectId))?.areaId ?? null;
    if (!takes(areaId)) return [];
    return [{ areaId, day: row.day as BusinessDay, campaignId: row.campaignId, roadmapItemId: row.roadmapItemId, usdCents: row.usdCents }];
  });
}
