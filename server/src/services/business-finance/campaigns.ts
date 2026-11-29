/**
 * Fork (finance): ad campaign mapping, phase 2 (doc/business-finance.md §2.3.4, §6.4, §6.6.6, §4.5–§4.6, §5.2, §12.1).
 *
 * The ad channels' sources report their campaigns (`business_campaigns`, kind `ad_campaign`, written by the batch
 * writer). A campaign's spend belongs to an area: the one it is mapped to (`area_id`), else the single live area of its
 * channel and product, the default the batch writer gives each new row (§6.6.6 step 1; one live area per channel and
 * product, decision 5). The batch writer sets a row's area only when it first writes the row, so a mapping change moves
 * the campaign's rows too.
 *
 * - `listBusinessCampaigns`: `GET /campaigns` (owner, marketing decider): each ad campaign with its mapping (`areaId`),
 *   the area its spend lands in (`resolvedAreaId`, the batch writer's rule), its Paperclip campaign, the "Dikkat" mark,
 *   the attribution key and its ad spend this finance month (days 1 to yesterday). `unmapped` keeps the campaigns whose
 *   spend lands in no area (`resolvedAreaId` null: not mapped and no live area of their channel and product).
 * - `updateBusinessCampaign`: `PATCH /campaigns/:campaignId`. An area must be live and of the campaign's own channel and
 *   product (409 `area_archived`, 422 `area_channel_mismatch`, 422 `campaign_not_in_area`); null maps the campaign back
 *   to its default. The campaign's live spend rows (source rows and their replacements, open months only) move to the
 *   area the campaign now resolves to, under the batch writer's source lock. A Paperclip campaign must be a live roadmap
 *   item of kind `campaign` (404). `brandSearch` is the "Dikkat" mark (brand-search campaigns are read with the total
 *   ratio, §4.5–§4.6). `attributionKey` (Adapty's `attribution_campaign` value; null = the external id) is the owner's
 *   (the route answers 403 otherwise); a value the Adapty pull cannot read (`adaptyReadableCampaignKey`: the batch
 *   writer's id pattern, never Apple's test campaign) answers 422 `attribution_key_invalid` before anything moves
 *   (decision F of the phase-2 review). Activity `business_finance.campaign_mapped` `{ campaignId, changed }`, plus
 *   `movedEntries` (a count) when rows moved; no amounts or names (H11).
 * - `loadBusinessUnmappedAdSpend`: the ad spend of a day range that no area counts, the same amount as Bütçe's "Alana
 *   bağlı değil" line (rows without an area, less the rows the default-area rule of decision B counts in a live area),
 *   with the number of ad campaigns it comes from; the summary's attention list reads it (`unmapped_spend`, §4.1.4).
 *
 * Every query filters by `company_id` (H5): another company's campaign answers 404, another company's area or roadmap
 * item 422 `link_not_in_company` (§2.2). Inside a write, 404s come before 409s, which come before 422s (§5.3).
 *
 * Lock order of a mapping change (one order with the batch writers, phase-2 review #7, 2026-11-29): every advisory lock
 * first, then the row locks. The company's area lock (when the body names `areaId`; the area routes and decision B's
 * attach take it first too), the campaign's source lock (`lockBusinessSourceForIngest`, the batch writer's lock), then
 * the batch writer's lock of every Adapty source in id order (`lockBusinessAttributionSources`, which
 * `reconcileBusinessAttributionKeys` takes again before it moves the Adapty rows of the campaign's old and new
 * attribution value to the value's holder, decision 3); then, when the body names `areaId` (the spend rows may move),
 * the company's month lock shared (phase-3 integration decision 3, `month-locks.ts`: like every writer of ledger rows, so
 * no month closes between the move's closed-month check and its write); then the target area row `FOR SHARE` and the
 * campaign row `FOR NO KEY UPDATE`. The batch writers take their own source's lock (a device batch that creates campaigns, the Adapty
 * locks after it) and then insert rows whose foreign keys check the area and campaign rows `FOR KEY SHARE`; neither row
 * lock above ever waits for such a check, and no writer waits for a source lock while it holds a row this write needs, so
 * the two never deadlock. A batch that writes this campaign's rows finishes before the move and its rows move with the
 * others; a batch that starts later reads the new mapping. A mapping to an archived area takes no new rows
 * (`resolvedAreaId` and the batch writer fall back to the default area).
 */
import { and, eq, gte, inArray, isNull, lte, ne, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  businessAreas,
  businessCampaigns,
  businessDataSources,
  businessLedgerEntries,
  businessMonthCloses,
  roadmapItems,
} from "@paperclipai/db";
import {
  asOfDay as financeAsOfDay,
  businessMonthDays,
  compareCents,
  normalizeCents,
  subtractCents,
  sumCents,
  type BusinessCampaignListItem,
  type BusinessCampaignUpdateBody,
  type BusinessCents,
  type BusinessDay,
  type BusinessMonthDays,
} from "@paperclipai/shared";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError, type BusinessFinanceSettingsRow } from "./access.js";
import { lockCompanyAreas } from "./areas.js";
import { lockBusinessAttributionSources, reconcileBusinessAttributionKeys } from "./campaign-links.js";
import { lockBusinessSourceForIngest } from "./ingest.js";
import { loadDefaultAreaSpend } from "./ledger-default-area.js";
import { lockBusinessMonths } from "./month-locks.js";
import { ADAPTY_APPLE_TEST_CAMPAIGN_ID } from "./providers/adapty.js";
import { adaptyReadableCampaignKey } from "./providers/adapty-returns.js";
import { currentFinanceMonth } from "./settings.js";
import { financeTimeZone, type FinanceDbExecutor, type FinanceTx } from "./sources.js";

const ZERO = normalizeCents("0");

const CAMPAIGN_COLUMNS = {
  id: businessCampaigns.id,
  sourceId: businessCampaigns.sourceId,
  externalId: businessCampaigns.externalId,
  name: businessCampaigns.name,
  channel: businessCampaigns.channel,
  projectId: businessCampaigns.projectId,
  areaId: businessCampaigns.areaId,
  roadmapItemId: businessCampaigns.roadmapItemId,
  brandSearch: businessCampaigns.brandSearch,
  attributionKey: businessCampaigns.attributionKey,
  countries: businessCampaigns.countries,
  firstSeenDay: businessCampaigns.firstSeenDay,
  lastSeenDay: businessCampaigns.lastSeenDay,
  /** The batch writer's fallback product for a row whose campaign has none (`campaign.projectId ?? source.projectId`). */
  sourceProjectId: businessDataSources.projectId,
};

/** An ad campaign as this file reads it (with its source's product). */
export type BusinessCampaignMappingRow = {
  id: string;
  sourceId: string;
  externalId: string;
  name: string;
  channel: string;
  projectId: string | null;
  areaId: string | null;
  roadmapItemId: string | null;
  brandSearch: boolean;
  attributionKey: string | null;
  countries: string[] | null;
  firstSeenDay: string | null;
  lastSeenDay: string | null;
  sourceProjectId: string | null;
};

/** The company's ad campaigns (never Adapty screens, which the campaign money settings own), optionally narrowed. */
async function adCampaignRows(
  executor: FinanceDbExecutor,
  companyId: string,
  filter: { sourceId?: string; ids?: readonly string[] } = {},
): Promise<BusinessCampaignMappingRow[]> {
  return executor
    .select(CAMPAIGN_COLUMNS)
    .from(businessCampaigns)
    .leftJoin(
      businessDataSources,
      and(eq(businessDataSources.id, businessCampaigns.sourceId), eq(businessDataSources.companyId, businessCampaigns.companyId)),
    )
    .where(
      and(
        eq(businessCampaigns.companyId, companyId),
        eq(businessCampaigns.kind, "ad_campaign"),
        filter.sourceId === undefined ? undefined : eq(businessCampaigns.sourceId, filter.sourceId),
        filter.ids === undefined ? undefined : inArray(businessCampaigns.id, [...filter.ids]),
      ),
    );
}

/** One ad campaign of the company; a missing one, an Adapty screen and another company's campaign are 404. */
async function loadAdCampaign(executor: FinanceDbExecutor, companyId: string, campaignId: string): Promise<BusinessCampaignMappingRow> {
  const [row] = await adCampaignRows(executor, companyId, { ids: [campaignId] });
  if (!row) throw financeError("not_found", "Kampanya bulunamadı");
  return row;
}

function pairKey(channel: string, projectId: string | null): string {
  return `${channel}|${projectId ?? ""}`;
}

/** The product the batch writer gives a campaign's rows: the campaign's, else its source's (§6.6.6 step 1). */
function campaignProduct(row: Pick<BusinessCampaignMappingRow, "projectId" | "sourceProjectId">): string | null {
  return row.projectId ?? row.sourceProjectId ?? null;
}

/** The company's live areas: each channel and product's default (`byPair`) and every live id (`live`). */
interface LiveAreas {
  byPair: Map<string, string | null>;
  live: Set<string>;
}

/**
 * §6.6.6 step 1's default area for every channel and product: the single live (draft or active) area of the pair; a
 * pair two live areas share has none (decision 5 keeps one, the rule stays the batch writer's). A null product is a
 * pair of its own.
 */
async function liveAreas(executor: FinanceDbExecutor, companyId: string): Promise<LiveAreas> {
  const rows = await executor
    .select({ id: businessAreas.id, channel: businessAreas.channel, projectId: businessAreas.projectId })
    .from(businessAreas)
    .where(and(eq(businessAreas.companyId, companyId), ne(businessAreas.status, "archived")));
  const areas: LiveAreas = { byPair: new Map(), live: new Set() };
  for (const row of rows) {
    const key = pairKey(row.channel, row.projectId);
    areas.byPair.set(key, areas.byPair.has(key) ? null : row.id);
    areas.live.add(row.id);
  }
  return areas;
}

/**
 * The area a campaign's new rows get: its mapping while that area is live, else the default of its channel and product,
 * else none. Phase-2 integration: a mapping to an archived area takes no new rows, as in the batch writer.
 */
function resolvedAreaOf(
  row: Pick<BusinessCampaignMappingRow, "areaId" | "channel" | "projectId" | "sourceProjectId">,
  areas: LiveAreas,
): string | null {
  const mapped = row.areaId !== null && areas.live.has(row.areaId) ? row.areaId : null;
  return mapped ?? areas.byPair.get(pairKey(row.channel, campaignProduct(row))) ?? null;
}

/** The current finance month's days (1 to yesterday; none on the 1st). */
function currentMonthDays(settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null, now: Date): BusinessMonthDays {
  return businessMonthDays(currentFinanceMonth(settings, now), financeAsOfDay(now, financeTimeZone(settings)));
}

/** Non-voided ad spend per campaign over the month's complete days. */
async function monthSpendByCampaign(
  executor: FinanceDbExecutor,
  companyId: string,
  days: BusinessMonthDays,
  ids?: readonly string[],
): Promise<Map<string, BusinessCents>> {
  if (days.throughDay === null || (ids !== undefined && ids.length === 0)) return new Map();
  const t = businessLedgerEntries;
  const rows = await executor
    .select({ campaignId: t.businessCampaignId, cents: sql<string>`sum(${t.usdCents})::text` })
    .from(t)
    .where(
      and(
        eq(t.companyId, companyId),
        eq(t.category, "ad_spend"),
        isNull(t.voidedAt),
        gte(t.day, days.firstDay),
        lte(t.day, days.throughDay),
        ids === undefined ? sql`${t.businessCampaignId} is not null` : inArray(t.businessCampaignId, [...ids]),
      ),
    )
    .groupBy(t.businessCampaignId);
  return new Map(rows.flatMap((row) => (row.campaignId ? [[row.campaignId, normalizeCents(row.cents)] as const] : [])));
}

function campaignItem(
  row: BusinessCampaignMappingRow,
  areas: LiveAreas,
  spend: ReadonlyMap<string, BusinessCents>,
): BusinessCampaignListItem {
  return {
    id: row.id,
    kind: "ad_campaign",
    externalId: row.externalId,
    name: row.name,
    channel: row.channel,
    projectId: row.projectId,
    areaId: row.areaId,
    resolvedAreaId: resolvedAreaOf(row, areas),
    roadmapItemId: row.roadmapItemId,
    brandSearch: row.brandSearch,
    attributionKey: row.attributionKey,
    countries: [...(row.countries ?? [])],
    // An ad campaign always has both days (`business_campaigns_seen_days_check`).
    firstSeenDay: row.firstSeenDay as BusinessDay,
    lastSeenDay: row.lastSeenDay as BusinessDay,
    monthSpendCents: spend.get(row.id) ?? ZERO,
  };
}

async function campaignItems(
  executor: FinanceDbExecutor,
  companyId: string,
  rows: readonly BusinessCampaignMappingRow[],
  options: { settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null; now: Date },
): Promise<BusinessCampaignListItem[]> {
  if (rows.length === 0) return [];
  const areas = await liveAreas(executor, companyId);
  const spend = await monthSpendByCampaign(executor, companyId, currentMonthDays(options.settings, options.now), rows.length > 200 ? undefined : rows.map((row) => row.id));
  return rows.map((row) => campaignItem(row, areas, spend));
}

/**
 * `GET /campaigns` (§6.4): the company's ad campaigns, the biggest spenders of this finance month first, then by name
 * (Turkish order) and id. `sourceId` keeps one source's campaigns (an unknown or another company's id keeps none);
 * `unmapped` keeps the campaigns whose spend lands in no area.
 */
export async function listBusinessCampaigns(
  executor: FinanceDbExecutor,
  input: {
    companyId: string;
    settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null;
    now: Date;
    sourceId?: string;
    unmapped?: boolean;
  },
): Promise<BusinessCampaignListItem[]> {
  const rows = await adCampaignRows(executor, input.companyId, { sourceId: input.sourceId });
  const items = await campaignItems(executor, input.companyId, rows, input);
  return items
    .filter((item) => !input.unmapped || item.resolvedAreaId === null)
    .sort((a, b) => compareCents(b.monthSpendCents, a.monthSpendCents) || a.name.localeCompare(b.name, "tr") || a.id.localeCompare(b.id));
}

interface LinkedRow {
  id: string;
  companyId: string;
}

const TARGET_AREA_COLUMNS = {
  id: businessAreas.id,
  companyId: businessAreas.companyId,
  channel: businessAreas.channel,
  projectId: businessAreas.projectId,
  status: businessAreas.status,
};

/**
 * The target area of a mapping by id (any company, so another company's answers 422 later, unlocked); missing → 404.
 * This company's area is locked `FOR SHARE`, so an archive or a channel or product change cannot cross the mapping,
 * while a batch writer's insert of a row in that area (its foreign-key check, `FOR KEY SHARE`) never waits for it.
 */
async function findTargetArea(
  tx: FinanceTx,
  companyId: string,
  areaId: string,
): Promise<LinkedRow & { channel: string; projectId: string | null; status: string }> {
  const row = await tx
    .select(TARGET_AREA_COLUMNS)
    .from(businessAreas)
    .where(eq(businessAreas.id, areaId))
    .then((rows) => rows[0] ?? null);
  if (!row) throw financeError("not_found", "Alan bulunamadı");
  if (row.companyId !== companyId) return row;
  const locked = await tx
    .select(TARGET_AREA_COLUMNS)
    .from(businessAreas)
    .where(and(eq(businessAreas.companyId, companyId), eq(businessAreas.id, areaId)))
    .for("share")
    .then((rows) => rows[0] ?? null);
  if (!locked) throw financeError("not_found", "Alan bulunamadı");
  return locked;
}

/** A roadmap item by id (any company); missing → 404. Its kind and archive are checked once it is known to change. */
async function findRoadmapItem(
  tx: FinanceTx,
  roadmapItemId: string,
): Promise<LinkedRow & { kind: string; archivedAt: Date | null }> {
  const row = await tx
    .select({ id: roadmapItems.id, companyId: roadmapItems.companyId, kind: roadmapItems.kind, archivedAt: roadmapItems.archivedAt })
    .from(roadmapItems)
    .where(eq(roadmapItems.id, roadmapItemId))
    .then((rows) => rows[0] ?? null);
  if (!row) throw financeError("not_found", "Kampanya bulunamadı");
  return row;
}

/**
 * Moves the campaign's live spend rows to `areaId` (`area_id`, `updated_at`; an area is not an amount, so no revision or
 * history entry, as decision B's attach): its non-voided `ad_spend` source rows and the replacements of them, outside
 * closed months (a closed month keeps its figures). Returns how many rows moved.
 */
async function alignCampaignRows(tx: FinanceTx, companyId: string, campaignId: string, areaId: string | null, now: Date): Promise<number> {
  const t = businessLedgerEntries;
  const moved = await tx
    .update(t)
    .set({ areaId, updatedAt: now })
    .where(
      and(
        eq(t.companyId, companyId),
        eq(t.businessCampaignId, campaignId),
        eq(t.category, "ad_spend"),
        isNull(t.voidedAt),
        inArray(t.entryKind, ["source", "replacement"]),
        areaId === null ? sql`${t.areaId} is not null` : sql`${t.areaId} is distinct from ${areaId}::uuid`,
        sql`not exists (select 1 from ${businessMonthCloses} m where m.company_id = ${t.companyId} and m.state = 'closed' and m.month = to_char(${t.day}, 'YYYY-MM'))`,
      ),
    )
    .returning({ id: t.id });
  return moved.length;
}

export interface BusinessCampaignUpdateResult {
  campaign: BusinessCampaignListItem;
  /** The fields that changed (`areaId`, `roadmapItemId`, `brandSearch`, `attributionKey`). */
  changed: string[];
  /** Spend rows that moved to the campaign's area. */
  movedEntries: number;
  /** Adapty cohort and funnel rows whose campaign changed with this change (decision 3 of the phase-2 integration). */
  relinkedRows: number;
}

/**
 * `PATCH /campaigns/:campaignId` (§6.4). The caller has checked the role (owner or marketing decider; `attributionKey`
 * the owner only) and parsed the body. Ids compare case-insensitively (the database stores them lower-case). A body that
 * changes nothing writes nothing; a body that names `areaId` also brings rows the campaign's area does not hold yet back
 * into it, and logs only when one moved.
 */
export async function updateBusinessCampaign(
  db: Db,
  input: {
    companyId: string;
    campaignId: string;
    userId: string;
    body: BusinessCampaignUpdateBody;
    settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null;
    now: Date;
  },
): Promise<BusinessCampaignUpdateResult> {
  const { companyId, userId, body, now } = input;
  const found = await loadAdCampaign(db, companyId, input.campaignId);
  // The stored (lower-case) id from here on: activity rows and locks never carry the path's spelling.
  const campaignId = found.id;
  const nextAreaId = body.areaId === undefined ? undefined : body.areaId === null ? null : body.areaId.toLowerCase();
  const nextRoadmapItemId = body.roadmapItemId === undefined ? undefined : body.roadmapItemId === null ? null : body.roadmapItemId.toLowerCase();
  const publications: ActivityPublication[] = [];
  // A body that names no field changes nothing and takes no Adapty lock (it would move no row).
  const namesField = body.areaId !== undefined || body.roadmapItemId !== undefined || body.brandSearch !== undefined || body.attributionKey !== undefined;
  const outcome = await db.transaction(async (tx) => {
    // 1. Advisory locks first, in the one order of every writer (phase-2 review #7): the company's area writes one at a
    // time (an area route takes it first too), the batch writer's lock of the campaign's source, then every Adapty
    // source's in id order (the relink below moves their rows; their writers hold their own lock while they insert rows
    // that reference this campaign).
    if (nextAreaId !== undefined) await lockCompanyAreas(tx, companyId);
    await lockBusinessSourceForIngest(tx, found.sourceId);
    if (namesField) await lockBusinessAttributionSources(tx, companyId);
    // Phase-3 integration, decision 3: the month lock (shared) before the spend rows move, after the source locks and
    // before any row lock (`month-locks.ts`): a close in flight commits first, and its month's rows stay where they are.
    if (nextAreaId !== undefined) await lockBusinessMonths(tx, companyId, "read");
    // 2. Then the rows, in modes that a batch writer's foreign-key check (`FOR KEY SHARE`) never waits for: the target
    // area `FOR SHARE`, the campaign `FOR NO KEY UPDATE` (no key column changes).
    const target = nextAreaId ? await findTargetArea(tx, companyId, nextAreaId) : null;
    const item = nextRoadmapItemId ? await findRoadmapItem(tx, nextRoadmapItemId) : null;
    const current = await tx
      .select({ areaId: businessCampaigns.areaId, roadmapItemId: businessCampaigns.roadmapItemId, brandSearch: businessCampaigns.brandSearch, attributionKey: businessCampaigns.attributionKey })
      .from(businessCampaigns)
      .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.id, campaignId), eq(businessCampaigns.kind, "ad_campaign")))
      .for("no key update")
      .then((rows) => rows[0] ?? null);
    if (!current) throw financeError("not_found", "Kampanya bulunamadı");

    const areaChanges = nextAreaId !== undefined && nextAreaId !== current.areaId;
    const roadmapChanges = nextRoadmapItemId !== undefined && nextRoadmapItemId !== current.roadmapItemId;
    const keyChanges = body.attributionKey !== undefined && body.attributionKey !== current.attributionKey;
    // 404 (a roadmap item that is no live Paperclip campaign of this company), then 409, then 422 (§5.3).
    if (roadmapChanges && item && item.companyId === companyId && (item.kind !== "campaign" || item.archivedAt)) {
      throw financeError("not_found", "Kampanya bulunamadı");
    }
    if (areaChanges && target && target.companyId === companyId && target.status === "archived") {
      throw financeError("area_archived", "Arşivlenmiş alana kampanya bağlanmaz");
    }
    if (areaChanges && target && target.companyId !== companyId) {
      throw financeError("link_not_in_company", "Alan bu şirkete ait değil", { field: "areaId" });
    }
    if (roadmapChanges && item && item.companyId !== companyId) {
      throw financeError("link_not_in_company", "Yol haritası kampanyası bu şirkete ait değil", { field: "roadmapItemId" });
    }
    if (areaChanges && target) {
      if (target.channel !== found.channel) {
        throw financeError("area_channel_mismatch", "Kampanya yalnız kendi kanalının alanına bağlanır", {
          field: "areaId",
          reason: "channel",
          channel: found.channel,
          areaChannel: target.channel,
        });
      }
      if ((target.projectId ?? null) !== campaignProduct(found)) {
        throw financeError("campaign_not_in_area", "Kampanya yalnız kendi ürününün alanına bağlanır", { field: "areaId", reason: "product" });
      }
    }
    // Decision F of the phase-2 review: a key the Adapty pull cannot read (the rule it reads keys with) would unlink the
    // campaign's rows with nothing to bring them back, so it is refused before anything moves.
    if (keyChanges && body.attributionKey !== null && body.attributionKey !== undefined && !adaptyReadableCampaignKey(body.attributionKey)) {
      throw financeError("attribution_key_invalid", "Adapty bu ilişkilendirme anahtarını okuyamaz; hiçbir kaydın bağı değişmedi", {
        field: "attributionKey",
        reason: body.attributionKey === ADAPTY_APPLE_TEST_CAMPAIGN_ID ? "test_campaign" : "pattern",
      });
    }

    const patch: Partial<typeof businessCampaigns.$inferInsert> = {};
    const changed: string[] = [];
    if (areaChanges) {
      patch.areaId = nextAreaId ?? null;
      changed.push("areaId");
    }
    if (roadmapChanges) {
      patch.roadmapItemId = nextRoadmapItemId ?? null;
      changed.push("roadmapItemId");
    }
    if (body.brandSearch !== undefined && body.brandSearch !== current.brandSearch) {
      patch.brandSearch = body.brandSearch;
      changed.push("brandSearch");
    }
    if (keyChanges) {
      patch.attributionKey = body.attributionKey ?? null;
      changed.push("attributionKey");
    }
    if (changed.length > 0) {
      await tx
        .update(businessCampaigns)
        .set({ ...patch, mappedByUserId: userId, mappedAt: now, updatedAt: now })
        .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.id, campaignId)));
    }
    // 3. The campaign's rows follow the area it now resolves to (its live mapping, else its default; none without either).
    let movedEntries = 0;
    if (nextAreaId !== undefined) {
      const mapping = areaChanges ? nextAreaId ?? null : current.areaId;
      const resolved = resolvedAreaOf({ ...found, areaId: mapping }, await liveAreas(tx, companyId));
      movedEntries = await alignCampaignRows(tx, companyId, campaignId, resolved, now);
    }
    // 4. Phase-2 integration, decision 3: the Adapty rows that carry the campaign's attribution value (and its old one,
    // when the owner changed it) follow the value's holder, in this transaction: rows written before the campaign held the
    // value join it, and rows of the old value leave it, so no install day counts twice (campaign-links.ts).
    let relinkedRows = 0;
    if (changed.length > 0 || nextAreaId !== undefined) {
      const oldKey = current.attributionKey ?? found.externalId;
      const newKey = (patch.attributionKey !== undefined ? patch.attributionKey : current.attributionKey) ?? found.externalId;
      const relinked = await reconcileBusinessAttributionKeys(tx, { companyId, keys: [oldKey, newKey], now });
      relinkedRows = relinked.cohorts + relinked.measures;
    }
    if (changed.length > 0 || movedEntries > 0 || relinkedRows > 0) {
      await logActivity(
        tx as unknown as Db,
        {
          companyId,
          actorType: "user",
          actorId: userId,
          action: "business_finance.campaign_mapped",
          entityType: "business_campaign",
          entityId: campaignId,
          details: { campaignId, changed, ...(movedEntries > 0 ? { movedEntries } : {}), ...(relinkedRows > 0 ? { relinkedRows } : {}) },
        },
        publications,
      );
    }
    return { changed, movedEntries, relinkedRows };
  });
  for (const publication of publications) publishActivity(publication);
  const [campaign] = await campaignItems(db, companyId, [await loadAdCampaign(db, companyId, campaignId)], input);
  if (!campaign) throw financeError("not_found", "Kampanya bulunamadı");
  return { campaign, ...outcome };
}

/** The ad spend of a day range that no area counts, and how many ad campaigns it comes from. */
export interface BusinessUnmappedAdSpend {
  spentCents: BusinessCents;
  campaignCount: number;
}

/**
 * Ad spend of `from`…`to` that no area counts (Bütçe's "Alana bağlı değil", §4.3 item 9): the company's non-voided
 * `ad_spend` rows without an area, less the rows the default-area rule counts in the live area that alone holds their
 * channel and product (`loadDefaultAreaSpend`, decision B), so the amount is the budget loader's for the same days.
 * `campaignCount` counts the ad campaigns with such spend (rows that name no campaign add to the amount only). Null
 * when there is none.
 */
export async function loadBusinessUnmappedAdSpend(
  executor: FinanceDbExecutor,
  input: { companyId: string; from: BusinessDay; to: BusinessDay },
): Promise<BusinessUnmappedAdSpend | null> {
  if (input.from > input.to) return null;
  const t = businessLedgerEntries;
  const rows = await executor
    .select({ campaignId: t.businessCampaignId, cents: sql<string>`sum(${t.usdCents})::text` })
    .from(t)
    .where(
      and(
        eq(t.companyId, input.companyId),
        isNull(t.areaId),
        eq(t.category, "ad_spend"),
        isNull(t.voidedAt),
        gte(t.day, input.from),
        lte(t.day, input.to),
      ),
    )
    .groupBy(t.businessCampaignId);
  if (rows.length === 0) return null;
  const counted = new Map<string, string[]>();
  for (const row of await loadDefaultAreaSpend(executor, input)) {
    const key = row.campaignId ?? "";
    counted.set(key, [...(counted.get(key) ?? []), row.usdCents]);
  }
  const remaining: string[] = [];
  let campaignCount = 0;
  for (const row of rows) {
    const left = subtractCents(row.cents, sumCents(counted.get(row.campaignId ?? "") ?? []));
    if (compareCents(left, 0) === 0) continue;
    remaining.push(left);
    if (row.campaignId) campaignCount += 1;
  }
  const total = sumCents(remaining);
  return compareCents(total, 0) === 0 ? null : { spentCents: normalizeCents(total), campaignCount };
}
