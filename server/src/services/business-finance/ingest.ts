/**
 * Fork (finance): the batch writer (doc/business-finance.md §6.6) — the only code that writes source rows.
 *
 * The device route (`POST /device/ingest`, its body mapped by `deviceIngestBatch`) and the server pull both call
 * `ingestBusinessBatch` inside their own transaction. The source comes from the caller (the device key's source or the pull's leased row),
 * never from the body. A batch is authoritative for its window: rows of this source in the window that the
 * batch no longer carries are set to zero (never deleted); a re-sent window replaces earlier values in
 * place with a revision and a history entry. Fork (finance) phase 2: only the rows the batch replaces
 * (`replaces`, `ingest-plan.ts`): the pull's cohort batches replace nothing and its funnel batches only the
 * funnel's metrics, so they never zero the phase-1a window's rows of the same days, nor the reverse. Every dedupe key starts with the source id, so one source can
 * never overwrite another source's rows (H5), and `BUSINESS_SOURCE_PROVIDES` decides what a source may
 * write (§6.6.3: a leaked Apple device key can never fake income). The validation and plan that enforce this
 * (§6.6.3–§6.6.5, §6.6.9) are in `ingest-plan.ts`. Phase-2 integration (2026-11-29): which campaign or screen an Adapty
 * row belongs to, and the re-link when an ad campaign is created (decision 3), are in `campaign-links.ts`; a screen batch
 * replaces only the screens it read (`replaces.campaignKeys`, decision 2); a mapping counts only while its area is live.
 * Review 2, decision D: a returns row (cohort, funnel, screen) a batch carries unchanged still records the read (a cohort's
 * `measured_at`, a measure's `updated_at`; nothing else moves), so an owner's re-pull or a screen's new filter is known
 * to be read once it was.
 * Fork (finance, phase 3, §6.6.6 step 6): under the company's month lock, a ledger row of a closed month is never changed:
 * a re-sent value that differs, a key the window drops and a new key are booked as prior-period adjustments in the first
 * open month (counted `adjusted`; `month-adjustments.ts`), and so is a closed month's store report difference (decision 4
 * of the integration, `month-store-reports.ts`). Measures, campaigns and cohorts keep the open-month rules.
 *
 * Errors are HttpErrors carrying `details.code` (the §6.1 codes): 403 `source_scope`, 404 `not_found`,
 * 409 `source_not_accepting` / `business_finance_disabled` / `currency_changed` / `timezone_changed`,
 * 422 `ingest_rows_invalid` / `fx_rate_missing`. Messages are English (device and pull callers) and never
 * echo a value from the batch. The activity row carries counts only (H11); a device batch that skipped owed days also
 * logs `business_finance.resend_requested { sourceId, from, to }` as the system (§6.6.8).
 */
import { and, eq, gte, inArray, lte, ne, sql } from "drizzle-orm";
import {
  businessAreas,
  businessCampaigns,
  businessCohortReturns,
  businessDataSources,
  businessDeviceSetups,
  businessFinanceSettings,
  businessLedgerEntries,
  businessMeasures,
  businessMonthCloses,
  businessSourceKeys,
  type Db,
} from "@paperclipai/db";
import {
  BUSINESS_FINANCE_ERROR_CODES,
  BUSINESS_INGEST_LIMITS,
  BUSINESS_MEASURE_METRICS,
  addDays,
  businessCategoryMeta,
  businessMonthOfDay,
  businessSourceProvision,
  compareCents,
  majorToCents,
  multiplyCentsByRate,
  unitsToCents,
  type BusinessDay,
  type BusinessDeviceIngestBody,
  type BusinessFinanceErrorCode,
  type BusinessIngestResult,
  type BusinessIngestWriter,
  type BusinessMeasureMetric,
  type BusinessSourceProvision,
  type BusinessSourceService,
  type NormalizedBusinessBatch,
} from "@paperclipai/shared";
import { HttpError } from "../../errors.js";
import { logActivity, type ActivityPublication } from "../activity-log.js";
import {
  isBusinessScreenMetric,
  measureRowCampaignKey,
  reconcileBusinessAttributionKeys,
  resolveAttributedCampaigns,
  resolveSourceScreens,
  type BusinessCampaignLink,
} from "./campaign-links.js";
import { businessDeviceHistoryFloorFrom, businessDeviceReportTimeZone, businessDeviceYesterday } from "./device-history.js";
import { ratesForDays, type BusinessFxRate } from "./fx.js";
import { writeBusinessAttributionRows } from "./ingest-attribution.js"; // Fork (finance) AppsFlyer (doc §8.9).
import {
  InvalidRows,
  ingestError,
  planBatch,
  resolveIngestReplaces,
  validateWindow,
  type BatchPlan,
  type BatchRowLimits,
  type BusinessIngestReplaces,
} from "./ingest-plan.js";
// Fork (finance, phase 3): a closed month's rows stay; changes become prior-period adjustments (§6.6.6 step 6).
import {
  businessAdjustmentRateNeeds,
  businessClosedMonthDeltas,
  businessClosedMonthNewKey,
  businessDayInClosedMonth,
  businessSourceAdjustmentRows,
  loadBusinessClosedMonthLedger,
  type BusinessPendingAdjustment,
} from "./month-adjustments.js";
import { lockBusinessMonths } from "./month-locks.js";
import { bookBusinessClosedStoreReport } from "./month-store-reports.js";
import { lockBusinessSourceForIngest } from "./source-lock.js";

/**
 * The per-source write lock (§6.6.6): `pg_advisory_xact_lock(hashtextextended('paperclip:business-finance:source:<id>', 0))`.
 * Callers that also lock the source row take this first, so every writer of a source uses one lock order. Defined in
 * `source-lock.ts` (shared with `campaign-links.ts` without an import cycle) and exported from here as before.
 */
export { lockBusinessSourceForIngest };

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** A transaction (callers own it); a plain Db works too, but the advisory lock then lasts one statement. */
export type BusinessIngestDb = Db | DbTransaction;
type SourceRow = typeof businessDataSources.$inferSelect;
type LedgerInsert = typeof businessLedgerEntries.$inferInsert;
type MeasureInsert = typeof businessMeasures.$inferInsert;
type CohortInsert = typeof businessCohortReturns.$inferInsert;

const MAX_HISTORY = 20;
const INSERT_CHUNK = 500;
const ZERO_CENTS = unitsToCents(0n);
/**
 * Fork (finance) review 2, decision D: the returns reads' measures (the funnel's and the screens'). A row of these that a
 * batch carries unchanged still gets `updated_at`, as an unchanged cohort row gets `measured_at`, so the returns plan can
 * tell a day read after the owner's re-pull or a screen's new filter from one read before it (`pull-returns.ts`).
 */
const RETURNS_READ_METRICS: ReadonlySet<BusinessMeasureMetric> = new Set<BusinessMeasureMetric>([
  "installs", "trials_started_by_install", "new_paid_by_install", "screen_revenue_net", "screen_revenue_gross",
]);
/** Source service → the area channel its campaigns and ad spend belong to (inverse of BUSINESS_CHANNEL_SOURCE_SERVICES). */
const SERVICE_CHANNELS: Partial<Record<BusinessSourceService, string>> = {
  apple_ads: "apple_ads", meta_ads: "meta", google_ads: "google_ads", tiktok_ads: "tiktok",
};

/** The §6.1 code of an error thrown by the batch writer, or null for anything else (database, bug). */
export function businessIngestErrorCode(error: unknown): BusinessFinanceErrorCode | null {
  if (!(error instanceof HttpError)) return null;
  const code = (error.details as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" && code in BUSINESS_FINANCE_ERROR_CODES ? (code as BusinessFinanceErrorCode) : null;
}

export interface IngestBusinessBatchInput {
  companyId: string;
  /** The caller's source (the device key's source or the pull's leased row); re-read and locked here. */
  source: Pick<SourceRow, "id" | "companyId">;
  writer: BusinessIngestWriter;
  batch: NormalizedBusinessBatch;
  /** The application clock (tests and the pull pass their own). */
  now?: Date;
  /**
   * Fork (finance) phase 2: what the batch replaces in its window (§6.6.4, `BusinessIngestReplaces`); absent = the
   * ledger and every metric except the scoped ones (the phase-1a window and the device batches). The pull's cohort
   * batches replace nothing and its funnel batches only the funnel's metrics.
   */
  replaces?: BusinessIngestReplaces;
}

// ---------------------------------------------------------------------------
// §9.6 The device body → the batch writer's shape
// ---------------------------------------------------------------------------

/** Device row counts → measures (§9.6): `installs` is Apple's total installs, `tapInstalls` its tap installs. */
const DEVICE_ROW_MEASURES = [
  ["impressions", "ad_impressions"],
  ["taps", "ad_taps"],
  ["installs", "ad_installs"],
  ["tapInstalls", "ad_tap_installs"],
] as const satisfies ReadonlyArray<readonly [keyof BusinessDeviceIngestBody["rows"][number], BusinessMeasureMetric]>;

/**
 * A device batch's limits (§6.6.9, §9.6): `deviceRows` rows (`BUSINESS_INGEST_LIMITS`, set so that the 2 MB body limit
 * binds first), each giving at most one `ad_spend` row and one measure per `DEVICE_ROW_MEASURES` entry.
 */
const DEVICE_BATCH_LIMITS: BatchRowLimits = {
  ledger: BUSINESS_INGEST_LIMITS.deviceRows,
  measures: BUSINESS_INGEST_LIMITS.deviceRows * DEVICE_ROW_MEASURES.length,
};

/**
 * Maps a parsed `POST /device/ingest` body (§9.6) to the batch writer's shape: per (day, campaign, country) one
 * `ad_spend` ledger row (`amountCents = majorToCents(spend)`) and the measures `ad_impressions` (when sent),
 * `ad_taps`, `ad_installs` (Apple's total installs) and `ad_tap_installs` (when sent); campaigns from `campaigns` in
 * their order, then names only rows carry. Zero values are left out: the batch is authoritative for its window, so a
 * missing row reads as zero (§6.6.4). `accountTimeZone` — the time zone of the report's days, "UTC" from the kit —
 * becomes the provider time zone the first batch locks (§6.6.7). A row day outside the window and a repeated
 * (day, campaignId, country) refuse the batch here with 422 `ingest_rows_invalid`, indexed into the kit's `rows`
 * (list "rows"); window limits are reported as the writer reports them (list "window"). More rows than
 * `BUSINESS_INGEST_LIMITS.deviceRows` or more campaigns than `campaignRows` (5,000) refuse it the same way (list "rows"
 * or "campaigns", index null, reason `too_many_rows`): the schema caps neither list, so a count is never refused without
 * a code (review 1a decision 4; the 2 MB body limit binds before the row cap anyway).
 */
export function deviceIngestBatch(body: BusinessDeviceIngestBody, now: Date = new Date()): NormalizedBusinessBatch {
  const invalid = new InvalidRows();
  if (body.rows.length > BUSINESS_INGEST_LIMITS.deviceRows) invalid.add("rows", null, "too_many_rows");
  if (body.campaigns.length > BUSINESS_INGEST_LIMITS.campaignRows) invalid.add("campaigns", null, "too_many_rows");
  invalid.throwIfAny();
  const window = validateWindow(body.window, now, invalid, "window", BUSINESS_INGEST_LIMITS.windowMaxDays);
  const windowValid = window !== null && window.from <= window.to;
  const campaigns: NormalizedBusinessBatch["campaigns"] = body.campaigns.map((campaign) => ({
    externalId: campaign.campaignId,
    name: campaign.name,
    ...(campaign.status ? { providerStatus: campaign.status } : {}),
  }));
  const named = new Set(body.campaigns.map((campaign) => campaign.campaignId));
  const seen = new Set<string>();
  const ledger: NormalizedBusinessBatch["ledger"] = [];
  const measures: NormalizedBusinessBatch["measures"] = [];
  body.rows.forEach((row, index) => {
    if (windowValid && (row.day < window.from || row.day > window.to)) { invalid.add("rows", index, "day_outside_window"); return; }
    const rowKey = `${row.day}|${row.campaignId}|${row.country ?? "-"}`;
    if (seen.has(rowKey)) { invalid.add("rows", index, "duplicate_row"); return; }
    seen.add(rowKey);
    if (row.campaignName && !named.has(row.campaignId)) {
      named.add(row.campaignId);
      campaigns.push({ externalId: row.campaignId, name: row.campaignName });
    }
    const base = { day: row.day, campaignExternalId: row.campaignId, ...(row.country ? { country: row.country } : {}) };
    const amountCents = majorToCents(row.spend);
    if (compareCents(amountCents, 0) !== 0) ledger.push({ ...base, category: "ad_spend", amountCents });
    for (const [field, metric] of DEVICE_ROW_MEASURES) {
      const value = row[field];
      if (typeof value === "number" && value > 0) measures.push({ ...base, metric, value: String(value) });
    }
  });
  invalid.throwIfAny();
  return {
    batchKey: body.batchKey,
    window: { from: body.window.from, to: body.window.to },
    currency: body.currency,
    providerTimeZone: body.accountTimeZone,
    ledger,
    measures,
    campaigns,
    cohorts: [],
  };
}

// ---------------------------------------------------------------------------
// The write
// ---------------------------------------------------------------------------

function emptyResult(batch: NormalizedBusinessBatch): BusinessIngestResult {
  return {
    batchKey: batch.batchKey,
    window: { from: batch.window.from, to: batch.window.to },
    ledger: { inserted: 0, updated: 0, unchanged: 0, zeroed: 0, skippedVoided: 0, adjusted: 0 },
    measures: { inserted: 0, updated: 0, unchanged: 0, zeroed: 0 },
    campaigns: { inserted: 0, updated: 0 },
    cohorts: { inserted: 0, updated: 0, unchanged: 0 },
  };
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

async function assertAccepting(tx: BusinessIngestDb, source: SourceRow, writer: BusinessIngestWriter): Promise<BusinessSourceProvision> {
  if (source.archivedAt) throw ingestError("source_not_accepting", "This source is archived and accepts no data.");
  const [settings] = await tx
    .select({ enabledAt: businessFinanceSettings.enabledAt })
    .from(businessFinanceSettings)
    .where(eq(businessFinanceSettings.companyId, source.companyId));
  if (!settings?.enabledAt) throw ingestError("business_finance_disabled", "Finance is switched off for this company.");
  const provision = businessSourceProvision(source.service as BusinessSourceService);
  if (!provision) throw ingestError("source_not_accepting", "This source does not accept batches.");
  if (writer.kind === "device") {
    if (source.mode !== "device_push") throw ingestError("source_not_accepting", "This source does not accept device batches.");
    const [key] = await tx
      .select({ id: businessSourceKeys.id })
      .from(businessSourceKeys)
      .where(and(
        eq(businessSourceKeys.id, writer.keyId),
        eq(businessSourceKeys.companyId, source.companyId),
        eq(businessSourceKeys.sourceId, source.id),
        eq(businessSourceKeys.state, "active"),
      ));
    if (!key) throw ingestError("source_not_accepting", "This device key may not write this source.");
  } else {
    if (source.mode !== "server_pull") throw ingestError("source_not_accepting", "This source is not pulled by the server.");
    if (!writer.leaseToken || source.leaseToken !== writer.leaseToken) {
      throw ingestError("source_not_accepting", "The pull lost its lease; the result was dropped.");
    }
  }
  return provision;
}

type CampaignLink = BusinessCampaignLink;

/**
 * Ad channels: upsert the source's campaigns (§6.6.6 step 7), including ids that only appear in rows. Returns each id's
 * link and the ids of the campaigns created (their rows written earlier by Adapty are linked by the caller).
 */
async function upsertSourceCampaigns(
  tx: BusinessIngestDb,
  source: SourceRow,
  plan: BatchPlan,
  window: { from: BusinessDay; to: BusinessDay },
  now: Date,
  result: BusinessIngestResult,
): Promise<{ links: Map<string, CampaignLink>; created: string[] }> {
  const seen = new Map<string, { days: BusinessDay[]; countries: Set<string> }>();
  const touch = (externalId: string | null, day: BusinessDay, country: string | null) => {
    if (externalId === null) return;
    const entry = seen.get(externalId) ?? { days: [], countries: new Set<string>() };
    entry.days.push(day);
    if (country) entry.countries.add(country);
    seen.set(externalId, entry);
  };
  for (const row of plan.ledger) touch(row.campaignExternalId, row.day, row.country);
  for (const row of plan.measures) touch(row.campaignExternalId, row.day, row.country);
  const named = new Map(plan.campaigns.map((campaign) => [campaign.externalId, campaign]));
  const externalIds = Array.from(new Set([...named.keys(), ...seen.keys()]));
  const links = new Map<string, CampaignLink>();
  const createdIds: string[] = [];
  if (externalIds.length === 0) return { links, created: createdIds };
  const existing = new Map<string, typeof businessCampaigns.$inferSelect>();
  for (const part of chunked(externalIds, 1000)) {
    const rows = await tx
      .select()
      .from(businessCampaigns)
      .where(and(
        eq(businessCampaigns.companyId, source.companyId),
        eq(businessCampaigns.sourceId, source.id),
        inArray(businessCampaigns.externalId, part),
      ));
    for (const row of rows) existing.set(row.externalId, row);
  }
  const channel = SERVICE_CHANNELS[source.service as BusinessSourceService] ?? source.service;
  const inserts: Array<typeof businessCampaigns.$inferInsert> = [];
  for (const externalId of externalIds) {
    const info = named.get(externalId);
    const rowsSeen = seen.get(externalId);
    const days = rowsSeen?.days.slice().sort() ?? [];
    const firstDay = days[0] ?? null;
    const lastDay = days[days.length - 1] ?? null;
    const current = existing.get(externalId);
    if (!current) {
      inserts.push({
        companyId: source.companyId,
        sourceId: source.id,
        kind: "ad_campaign",
        externalId,
        name: info?.name ?? externalId,
        channel,
        projectId: source.projectId,
        countries: Array.from(rowsSeen?.countries ?? []).sort(),
        providerStatus: info?.providerStatus ?? null,
        // A campaign named without rows in this batch gets the window's last day (the column is required).
        firstSeenDay: firstDay ?? window.to,
        lastSeenDay: lastDay ?? window.to,
        createdAt: now,
        updatedAt: now,
      });
      continue;
    }
    const countries = new Set([...(current.countries ?? []), ...(rowsSeen?.countries ?? [])]);
    const nextCountries = Array.from(countries).sort();
    const nextFirst = firstDay && (!current.firstSeenDay || firstDay < current.firstSeenDay) ? firstDay : current.firstSeenDay;
    const nextLast = lastDay && (!current.lastSeenDay || lastDay > current.lastSeenDay) ? lastDay : current.lastSeenDay;
    const nextName = info?.name ?? current.name;
    const nextStatus = info?.providerStatus ?? current.providerStatus;
    const changed = nextName !== current.name || nextStatus !== current.providerStatus || nextFirst !== current.firstSeenDay
      || nextLast !== current.lastSeenDay || nextCountries.join(",") !== [...(current.countries ?? [])].sort().join(",");
    if (changed) {
      await tx
        .update(businessCampaigns)
        .set({ name: nextName, providerStatus: nextStatus, countries: nextCountries, firstSeenDay: nextFirst, lastSeenDay: nextLast, updatedAt: now })
        .where(and(eq(businessCampaigns.id, current.id), eq(businessCampaigns.companyId, source.companyId)));
      result.campaigns.updated++;
    }
    links.set(externalId, { id: current.id, projectId: current.projectId, areaId: current.areaId });
  }
  for (const part of chunked(inserts, INSERT_CHUNK)) {
    const created = await tx
      .insert(businessCampaigns)
      .values(part)
      .returning({ id: businessCampaigns.id, externalId: businessCampaigns.externalId, projectId: businessCampaigns.projectId, areaId: businessCampaigns.areaId });
    for (const row of created) {
      links.set(row.externalId, { id: row.id, projectId: row.projectId, areaId: row.areaId });
      createdIds.push(row.externalId);
    }
    result.campaigns.inserted += created.length;
  }
  return { links, created: createdIds };
}

/** The live areas of the source's channel: the single one of each product (null when two share it) and every live id. */
interface ChannelAreas { byProject: Map<string, string | null>; live: Set<string> }

/**
 * §6.6.6 step 1: an ad-spend row's area is its campaign's mapping while that area is live, else the single live area of
 * the channel and product. Fork (finance) phase-2 integration: a mapping to an archived area no longer takes new rows (an
 * archived area counts no spend); they fall back to the default, as `GET /campaigns` resolves them.
 */
async function channelAreas(tx: BusinessIngestDb, source: SourceRow): Promise<ChannelAreas> {
  const channel = SERVICE_CHANNELS[source.service as BusinessSourceService];
  const areas: ChannelAreas = { byProject: new Map(), live: new Set() };
  if (!channel) return areas;
  const rows = await tx
    .select({ id: businessAreas.id, projectId: businessAreas.projectId })
    .from(businessAreas)
    .where(and(eq(businessAreas.companyId, source.companyId), eq(businessAreas.channel, channel), ne(businessAreas.status, "archived")));
  const counts = new Map<string, number>();
  for (const row of rows) {
    const project = row.projectId ?? "";
    counts.set(project, (counts.get(project) ?? 0) + 1);
    areas.byProject.set(project, row.id);
    areas.live.add(row.id);
  }
  for (const [project, count] of counts) if (count !== 1) areas.byProject.set(project, null);
  return areas;
}

function historyWith(
  history: ReadonlyArray<{ at: string; amountCents: string; usdCents: string; batchKey: string | null }> | null,
  previous: { amountCents: string; usdCents: string; batchKey: string | null },
  now: Date,
) {
  const next = [...(history ?? []), { at: now.toISOString(), amountCents: previous.amountCents, usdCents: previous.usdCents, batchKey: previous.batchKey }];
  return next.slice(Math.max(0, next.length - MAX_HISTORY));
}

/**
 * §6.6.8 the device re-read cursor (`resend_from`, "Şu günden yeniden çek"): the oldest report day the device has not
 * sent again since the owner asked; the device resumes from it (`resumeFromDay`, §9.8). Pure: `yesterday` is the
 * device's yesterday in the report days' zone. A cursor older than `yesterday − 87` counts as that day, because Apple
 * keeps 88 days of reports and older days can never come (the status route clamps `resumeFromDay` the same way).
 * A window that starts at or before the cursor carries every day from the cursor to `window.to` (the batch is
 * authoritative for its window, §6.6.4), so it moves the cursor to `window.to + 1` and clears it once `window.to`
 * reaches yesterday. Every other window leaves the stored day: one that starts after the cursor may leave a day before
 * it unsent (chunks sent newest first, or an older chunk refused), and one that ends before it would move it back.
 * So the cursor never passes a day that was not sent again, whatever the kit's chunk order; newest-first chunks only
 * make the device re-send some days on its next run.
 */
export function nextDeviceResendFrom(
  resendFrom: BusinessDay | null,
  window: { from: BusinessDay; to: BusinessDay },
  yesterday: BusinessDay,
): BusinessDay | null {
  if (resendFrom === null) return null;
  const oldest = businessDeviceHistoryFloorFrom(yesterday);
  const cursor = resendFrom < oldest ? oldest : resendFrom;
  if (window.from > cursor || window.to < cursor) return resendFrom;
  return window.to >= yesterday ? null : addDays(window.to, 1);
}

/**
 * §6.6.8 the first report day a device still owes when this window starts after it, else null. That day is
 * `last_data_day + 1`, or the 88-day floor (`yesterday − 87`) before any data, and never before the floor (older days
 * can never come); a day after yesterday is not owed. The kit sends oldest first and ends a run at the first refused
 * chunk, but the server does not depend on it: a window that skips owed days (chunks sent newest first, or a run that
 * carried on after a refusal) opens the re-read cursor at the first of them (`nextResendFromAfter`), so the device
 * re-sends the outage's days and `nextDeviceResendFrom` ends the re-read once they came.
 */
export function deviceOwedDayBefore(
  lastDataDay: BusinessDay | null,
  window: { from: BusinessDay; to: BusinessDay },
  yesterday: BusinessDay,
): BusinessDay | null {
  const floor = businessDeviceHistoryFloorFrom(yesterday);
  const afterLast = lastDataDay === null ? floor : addDays(lastDataDay, 1);
  const owed = afterLast < floor ? floor : afterLast;
  return owed <= yesterday && window.from > owed ? owed : null;
}

/**
 * The cursor after this batch, and the owed days this batch opened it for (null when it did not): from the first owed
 * day to the day before the window, the days the window skipped. A device batch first opens it at an owed day the
 * window skipped (`deviceOwedDayBefore`, when earlier than the stored cursor), then moves it (`nextDeviceResendFrom`);
 * yesterday is taken in the report days' zone (the locked provider zone, else this batch's, else UTC:
 * `businessDeviceReportTimeZone`). A pull keeps its own cursor: its outcome write stores it, outage gaps included (§8.4).
 */
function nextResendFromAfter(
  source: SourceRow,
  batch: NormalizedBusinessBatch,
  writer: BusinessIngestWriter,
  now: Date,
): { resendFrom: BusinessDay | null; opened: { from: BusinessDay; to: BusinessDay } | null } {
  if (writer.kind !== "device") return { resendFrom: source.resendFrom, opened: null };
  const yesterday = businessDeviceYesterday(businessDeviceReportTimeZone(source.providerTimeZone, batch.providerTimeZone), now);
  const owed = deviceOwedDayBefore(source.lastDataDay, batch.window, yesterday);
  const openedAt = owed !== null && (source.resendFrom === null || owed < source.resendFrom) ? owed : null;
  return {
    resendFrom: nextDeviceResendFrom(openedAt ?? source.resendFrom, batch.window, yesterday),
    opened: openedAt === null ? null : { from: openedAt, to: addDays(batch.window.from, -1) },
  };
}

/**
 * Write one normalized batch for one source (§6.6). Runs inside the caller's transaction; activity
 * publications are pushed to `publications` and must be published by the caller after commit.
 */
export async function ingestBusinessBatch(
  tx: BusinessIngestDb,
  publications: ActivityPublication[],
  input: IngestBusinessBatchInput,
): Promise<BusinessIngestResult> {
  const now = input.now ?? new Date();
  const { batch, writer, companyId } = input;
  if (input.source.companyId !== companyId) {
    throw ingestError("source_scope", "This source belongs to another company; nothing was written.");
  }
  await lockBusinessSourceForIngest(tx, input.source.id);
  const [source] = await tx
    .select()
    .from(businessDataSources)
    .where(and(eq(businessDataSources.id, input.source.id), eq(businessDataSources.companyId, companyId)))
    .for("update");
  if (!source) throw ingestError("not_found", "Source not found.");
  const provision = await assertAccepting(tx, source, writer);
  const plan = planBatch(source, provision, batch, now, writer.kind === "device" ? DEVICE_BATCH_LIMITS : undefined, input.replaces);
  const window = { from: batch.window.from, to: batch.window.to };
  const replaced = resolveIngestReplaces(input.replaces);
  const replacedMetrics = Array.from(replaced.measures);
  // Fork (finance, phase 3): the company's month lock (shared) after the source lock and before the rate lock and any
  // write, so no month closes between this batch's check and its rows (`month-locks.ts`).
  await lockBusinessMonths(tx, companyId, "read");

  // §6.6.7 locks: the first accepted batch sets them; another value is refused until the owner resets them.
  if (source.providerCurrency && source.providerCurrency !== batch.currency) {
    throw ingestError("currency_changed", "The batch currency differs from the currency this source is locked to.");
  }
  if (batch.providerTimeZone && source.providerTimeZone && source.providerTimeZone !== batch.providerTimeZone) {
    throw ingestError("timezone_changed", "The batch time zone differs from the time zone this source is locked to.");
  }

  // §3.5: every ledger day needs a rate (USD is 1); a missing rate refuses the batch.
  const rates = await ratesForDays(tx, companyId, batch.currency, plan.ledger.map((row) => row.day));
  for (const row of plan.ledger) {
    if (!rates.get(row.day)) throw ingestError("fx_rate_missing", "No exchange rate exists for this currency on or before a day of the batch.");
  }

  const result = emptyResult(batch);
  let campaignLinks: Map<string, CampaignLink>;
  let screenLinks = new Map<string, CampaignLink>();
  let relinkedRows = 0;
  if (provision.campaigns) {
    const upserted = await upsertSourceCampaigns(tx, source, plan, window, now, result);
    campaignLinks = upserted.links;
    // Phase-2 integration, decision 3: Adapty rows written before these campaigns existed join them now.
    if (upserted.created.length > 0) {
      const relinked = await reconcileBusinessAttributionKeys(tx, { companyId, keys: upserted.created, now });
      relinkedRows = relinked.cohorts + relinked.measures;
    }
  } else {
    // Adapty names ad campaigns by attribution value and its screens by their own id (campaign-links.ts).
    const keyed = (rows: ReadonlyArray<{ campaignExternalId: string | null }>) =>
      rows.map((row) => row.campaignExternalId).filter((key): key is string => key !== null);
    campaignLinks = await resolveAttributedCampaigns(tx, companyId, [
      ...keyed(plan.ledger),
      ...keyed(plan.measures.filter((row) => !isBusinessScreenMetric(row.metric))),
      ...plan.cohorts.map((row) => row.campaignKey).filter((key): key is string => key !== null),
    ]);
    const screenKeys = keyed(plan.measures.filter((row) => isBusinessScreenMetric(row.metric)));
    if (screenKeys.length > 0) screenLinks = await resolveSourceScreens(tx, source, screenKeys);
  }
  const measureLink = (row: { metric: string; campaignExternalId: string | null }) =>
    row.campaignExternalId === null ? null : (isBusinessScreenMetric(row.metric) ? screenLinks : campaignLinks).get(row.campaignExternalId) ?? null;
  const areas: ChannelAreas = plan.ledger.some((row) => row.category === "ad_spend")
    ? await channelAreas(tx, source)
    : { byProject: new Map(), live: new Set() };
  const sourceKeyId = writer.kind === "device" ? writer.keyId : null;
  const writerKind = writer.kind;

  // Ledger (§6.6.6 steps 1–5 and the authoritative window of §6.6.4). A batch that does not replace the ledger (phase 2:
  // the pull's cohort and funnel batches) carries no ledger row and leaves the window's ledger alone.
  const existingLedger = !replaced.ledger ? [] : await tx
    .select({
      id: businessLedgerEntries.id,
      dedupeKey: businessLedgerEntries.dedupeKey,
      amountCents: businessLedgerEntries.amountCents,
      usdCents: businessLedgerEntries.usdCents,
      currency: businessLedgerEntries.currency,
      voidedAt: businessLedgerEntries.voidedAt,
      entryKind: businessLedgerEntries.entryKind,
      revision: businessLedgerEntries.revision,
      revisionHistory: businessLedgerEntries.revisionHistory,
      batchKey: businessLedgerEntries.batchKey,
      // Fork (finance, phase 3): what a prior-period adjustment copies from the row it corrects.
      day: businessLedgerEntries.day,
      direction: businessLedgerEntries.direction,
      category: businessLedgerEntries.category,
      areaId: businessLedgerEntries.areaId,
      projectId: businessLedgerEntries.projectId,
      roadmapItemId: businessLedgerEntries.roadmapItemId,
      businessCampaignId: businessLedgerEntries.businessCampaignId,
      country: businessLedgerEntries.country,
      subscriptionKind: businessLedgerEntries.subscriptionKind,
      acquisition: businessLedgerEntries.acquisition,
    })
    .from(businessLedgerEntries)
    .where(and(
      eq(businessLedgerEntries.companyId, companyId),
      eq(businessLedgerEntries.sourceId, source.id),
      gte(businessLedgerEntries.day, window.from),
      lte(businessLedgerEntries.day, window.to),
    ));
  const ledgerByKey = new Map(existingLedger.map((row) => [row.dedupeKey, row]));
  const ledgerInserts: LedgerInsert[] = [];
  const incomingLedgerKeys = new Set<string>();
  // Fork (finance, phase 3, §6.6.6 step 6): the window's closed months and the adjustments their keys already have.
  const closedLedger = replaced.ledger ? await loadBusinessClosedMonthLedger(tx, { companyId, sourceId: source.id, window }) : null;
  const adjustments: BusinessPendingAdjustment[] = [];
  for (const row of plan.ledger) {
    incomingLedgerKeys.add(row.key);
    const fx = rates.get(row.day) as BusinessFxRate;
    const usdCents = multiplyCentsByRate(row.amountCents, fx.rate);
    const existing = ledgerByKey.get(row.key);
    if (!existing) {
      const campaign = row.campaignExternalId === null ? null : campaignLinks.get(row.campaignExternalId) ?? null;
      const projectId = campaign?.projectId ?? source.projectId;
      // A mapping counts only while its area is live (phase-2 integration): else the channel and product's default.
      const mapped = campaign?.areaId && areas.live.has(campaign.areaId) ? campaign.areaId : null;
      const areaId = row.category === "ad_spend" ? mapped ?? areas.byProject.get(projectId ?? "") ?? null : null;
      const meta = businessCategoryMeta(row.category);
      const insert: LedgerInsert = {
        companyId,
        day: row.day,
        direction: meta.direction,
        category: row.category,
        entryKind: "source",
        areaId,
        projectId,
        businessCampaignId: campaign?.id ?? null,
        country: row.country,
        subscriptionKind: row.subscriptionKind,
        acquisition: row.acquisition,
        sourceId: source.id,
        amountCents: row.amountCents,
        currency: batch.currency,
        fxRate: fx.rate,
        fxRateDay: fx.rateDay,
        fxEstimated: fx.estimated,
        usdCents,
        certainty: "estimated",
        dedupeKey: row.key,
        writerKind,
        sourceKeyId,
        batchKey: batch.batchKey,
        firstReceivedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      if (closedLedger && businessDayInClosedMonth(closedLedger, row.day)) {
        // Fork (finance, phase 3): a new key in a closed month is held by a zero row there (the month keeps its figures);
        // its amount is a prior-period adjustment in the first open month.
        const { placeholder, pending } = businessClosedMonthNewKey(closedLedger, insert);
        ledgerInserts.push(placeholder);
        if (pending) { adjustments.push(pending); result.ledger.adjusted++; } else result.ledger.inserted++;
        continue;
      }
      ledgerInserts.push(insert);
      result.ledger.inserted++;
      continue;
    }
    if (existing.voidedAt) { result.ledger.skippedVoided++; continue; }
    if (businessDayInClosedMonth(closedLedger, existing.day)) {
      // Fork (finance, phase 3, §6.6.6 step 6): the closed month's row stays; a changed value is an adjustment.
      const deltas = businessClosedMonthDeltas({
        original: existing,
        booked: closedLedger?.booked.get(existing.dedupeKey),
        target: { amountCents: row.amountCents, currency: batch.currency },
      });
      if (deltas.length === 0) { result.ledger.unchanged++; continue; }
      adjustments.push({ original: existing, deltas });
      result.ledger.adjusted++;
      continue;
    }
    if (existing.currency === batch.currency && compareCents(existing.amountCents, row.amountCents) === 0) {
      result.ledger.unchanged++;
      continue;
    }
    await tx
      .update(businessLedgerEntries)
      .set({
        amountCents: row.amountCents,
        currency: batch.currency,
        usdCents,
        fxRate: fx.rate,
        fxRateDay: fx.rateDay,
        fxEstimated: fx.estimated,
        revision: existing.revision + 1,
        revisionHistory: historyWith(existing.revisionHistory, existing, now),
        batchKey: batch.batchKey,
        writerKind,
        sourceKeyId,
        updatedAt: now,
      })
      .where(and(eq(businessLedgerEntries.id, existing.id), eq(businessLedgerEntries.companyId, companyId)));
    result.ledger.updated++;
  }
  const ledgerPrefix = `src:${source.id}:l:`;
  for (const existing of existingLedger) {
    if (incomingLedgerKeys.has(existing.dedupeKey) || existing.voidedAt || existing.entryKind !== "source") continue;
    if (!existing.dedupeKey.startsWith(ledgerPrefix)) continue;
    if (businessDayInClosedMonth(closedLedger, existing.day)) {
      // Fork (finance, phase 3): a closed month's key the window no longer carries goes to zero through an adjustment.
      const deltas = businessClosedMonthDeltas({ original: existing, booked: closedLedger?.booked.get(existing.dedupeKey), target: null });
      if (deltas.length > 0) { adjustments.push({ original: existing, deltas }); result.ledger.adjusted++; }
      continue;
    }
    if (compareCents(existing.amountCents, 0) === 0) continue;
    await tx
      .update(businessLedgerEntries)
      .set({
        amountCents: ZERO_CENTS,
        usdCents: ZERO_CENTS,
        revision: existing.revision + 1,
        revisionHistory: historyWith(existing.revisionHistory, existing, now),
        batchKey: batch.batchKey,
        writerKind,
        sourceKeyId,
        updatedAt: now,
      })
      .where(and(eq(businessLedgerEntries.id, existing.id), eq(businessLedgerEntries.companyId, companyId)));
    result.ledger.zeroed++;
  }
  for (const part of chunked(ledgerInserts, INSERT_CHUNK)) await tx.insert(businessLedgerEntries).values(part);
  if (closedLedger && adjustments.length > 0) {
    // Fork (finance, phase 3): each adjustment is priced with its booking day's rate, like any row of that open month.
    const rateMaps = new Map<string, Map<BusinessDay, BusinessFxRate | null>>();
    for (const [currency, days] of businessAdjustmentRateNeeds(closedLedger, adjustments)) {
      rateMaps.set(currency, await ratesForDays(tx, companyId, currency, days));
    }
    const adjustmentRows = businessSourceAdjustmentRows(closedLedger, adjustments, rateMaps, {
      companyId, sourceId: source.id, writerKind, sourceKeyId, batchKey: batch.batchKey, now,
    });
    if (adjustmentRows === null) throw ingestError("fx_rate_missing", "No exchange rate exists for this currency on or before a day of the batch.");
    for (const part of chunked(adjustmentRows, INSERT_CHUNK)) await tx.insert(businessLedgerEntries).values(part);
  }

  // Measures: same rules, no voids and no history, over the metrics the batch replaces (phase 2: the phase-1a window
  // and the funnel's install-day counts share days but never zero each other's rows, §6.6.4).
  const existingMeasures = replacedMetrics.length === 0 ? [] : await tx
    .select({
      id: businessMeasures.id,
      dedupeKey: businessMeasures.dedupeKey,
      value: businessMeasures.value,
      revision: businessMeasures.revision,
      businessCampaignId: businessMeasures.businessCampaignId,
    })
    .from(businessMeasures)
    .where(and(
      eq(businessMeasures.companyId, companyId),
      eq(businessMeasures.sourceId, source.id),
      gte(businessMeasures.day, window.from),
      lte(businessMeasures.day, window.to),
      inArray(businessMeasures.metric, replacedMetrics),
    ));
  const measuresByKey = new Map(existingMeasures.map((row) => [row.dedupeKey, row]));
  const measureInserts: MeasureInsert[] = [];
  const incomingMeasureKeys = new Set<string>();
  // Review 2, decision D: returns rows read again with the same value (only `updated_at` moves, `RETURNS_READ_METRICS`).
  const rereadMeasureIds: string[] = [];
  for (const row of plan.measures) {
    incomingMeasureKeys.add(row.key);
    const existing = measuresByKey.get(row.key);
    const campaign = measureLink(row);
    if (!existing) {
      measureInserts.push({
        companyId,
        day: row.day,
        metric: row.metric,
        unit: BUSINESS_MEASURE_METRICS[row.metric].unit,
        value: row.value,
        projectId: campaign?.projectId ?? source.projectId,
        businessCampaignId: campaign?.id ?? null,
        country: row.country,
        acquisition: row.acquisition,
        sourceId: source.id,
        dedupeKey: row.key,
        sourceKeyId,
        batchKey: batch.batchKey,
        createdAt: now,
        updatedAt: now,
      });
      result.measures.inserted++;
      continue;
    }
    // Fork (finance) phase 2: a row that names a campaign always links to its key's holder now (decision 3 of the
    // integration): a funnel row written before its Apple campaign existed gains it, and one whose key moved to another
    // campaign (or to none: an attribution key changed, a value two campaigns share) leaves the old one.
    const linkId = campaign?.id ?? null;
    const relink = row.campaignExternalId !== null && existing.businessCampaignId !== linkId;
    if (compareCents(existing.value, row.value) === 0 && !relink) {
      result.measures.unchanged++;
      if (RETURNS_READ_METRICS.has(row.metric)) rereadMeasureIds.push(existing.id);
      continue;
    }
    await tx
      .update(businessMeasures)
      .set({
        value: row.value,
        revision: existing.revision + 1,
        batchKey: batch.batchKey,
        sourceKeyId,
        updatedAt: now,
        ...(relink ? { businessCampaignId: linkId, projectId: campaign?.projectId ?? source.projectId } : {}),
      })
      .where(and(eq(businessMeasures.id, existing.id), eq(businessMeasures.companyId, companyId)));
    result.measures.updated++;
  }
  const measurePrefix = `src:${source.id}:m:`;
  // A batch scoped to some campaigns (phase 2: the screens it read) zeroes only their rows (`replaces.campaignKeys`).
  const zeroScope = replaced.campaignKeys;
  const zeroMeasureIds = existingMeasures
    .filter((row) => !incomingMeasureKeys.has(row.dedupeKey) && row.dedupeKey.startsWith(measurePrefix) && compareCents(row.value, 0) !== 0)
    .filter((row) => zeroScope === null || zeroScope.has(measureRowCampaignKey(row.dedupeKey) ?? ""))
    .map((row) => row.id);
  for (const part of chunked(zeroMeasureIds, 1000)) {
    await tx
      .update(businessMeasures)
      .set({ value: ZERO_CENTS, revision: sql`${businessMeasures.revision} + 1`, batchKey: batch.batchKey, sourceKeyId, updatedAt: now })
      .where(and(eq(businessMeasures.companyId, companyId), inArray(businessMeasures.id, part)));
  }
  result.measures.zeroed += zeroMeasureIds.length;
  for (const part of chunked(rereadMeasureIds, 1000)) {
    await tx
      .update(businessMeasures)
      .set({ updatedAt: now })
      .where(and(eq(businessMeasures.companyId, companyId), inArray(businessMeasures.id, part)));
  }
  for (const part of chunked(measureInserts, INSERT_CHUNK)) await tx.insert(businessMeasures).values(part);

  // Cohorts: upserted by key, never zeroed (§6.6.4).
  if (plan.cohorts.length > 0 && batch.cohortWindow) {
    const existingCohorts = await tx
      .select()
      .from(businessCohortReturns)
      .where(and(
        eq(businessCohortReturns.companyId, companyId),
        eq(businessCohortReturns.sourceId, source.id),
        gte(businessCohortReturns.installDay, batch.cohortWindow.from),
        lte(businessCohortReturns.installDay, batch.cohortWindow.to),
      ));
    const cohortsByKey = new Map(existingCohorts.map((row) => [row.dedupeKey, row]));
    const cohortInserts: CohortInsert[] = [];
    // Review 2, decision D: rows read again with the same amounts keep them; only `measured_at` ("last pull that wrote it").
    const rereadCohortIds: string[] = [];
    for (const row of plan.cohorts) {
      const existing = cohortsByKey.get(row.key);
      const campaign = row.campaignKey === null ? null : campaignLinks.get(row.campaignKey) ?? null;
      if (!existing) {
        cohortInserts.push({
          companyId,
          sourceId: source.id,
          projectId: source.projectId,
          scope: row.scope,
          businessCampaignId: row.scope === "campaign" ? campaign?.id ?? null : null,
          installDay: row.installDay,
          ageDays: row.ageDays,
          grossCents: row.grossCents,
          proceedsCents: row.proceedsCents,
          netCents: row.netCents,
          paidSubscribers: row.paidSubscribers,
          installs: row.installs,
          measuredAt: now,
          dedupeKey: row.key,
          createdAt: now,
          updatedAt: now,
        });
        result.cohorts.inserted++;
        continue;
      }
      const same = compareCents(existing.grossCents, row.grossCents) === 0
        && compareCents(existing.proceedsCents, row.proceedsCents) === 0
        && compareCents(existing.netCents, row.netCents) === 0
        && existing.paidSubscribers === row.paidSubscribers
        && existing.installs === row.installs;
      // Fork (finance) phase 2: a campaign row links to its key's holder now, as the measures above (decision 3).
      const linkId = row.scope === "campaign" ? campaign?.id ?? null : null;
      const relink = row.scope === "campaign" && existing.businessCampaignId !== linkId;
      if (same && !relink) {
        result.cohorts.unchanged++;
        rereadCohortIds.push(existing.id);
        continue;
      }
      await tx
        .update(businessCohortReturns)
        .set({
          grossCents: row.grossCents,
          proceedsCents: row.proceedsCents,
          netCents: row.netCents,
          paidSubscribers: row.paidSubscribers,
          installs: row.installs,
          measuredAt: now,
          revision: existing.revision + 1,
          updatedAt: now,
          ...(relink ? { businessCampaignId: linkId } : {}),
        })
        .where(and(eq(businessCohortReturns.id, existing.id), eq(businessCohortReturns.companyId, companyId)));
      result.cohorts.updated++;
    }
    for (const part of chunked(rereadCohortIds, 1000)) {
      await tx
        .update(businessCohortReturns)
        .set({ measuredAt: now })
        .where(and(eq(businessCohortReturns.companyId, companyId), inArray(businessCohortReturns.id, part)));
    }
    for (const part of chunked(cohortInserts, INSERT_CHUNK)) await tx.insert(businessCohortReturns).values(part);
  }

  // Fork (finance) AppsFlyer (doc §8.9): attribution rows, authoritative for the window like the rows above; never money.
  if (provision.attribution) result.attribution = await writeBusinessAttributionRows(tx, { companyId, source, rows: plan.attribution, window, currency: batch.currency, batchKey: batch.batchKey, now });
  // Store report (phase 3, §6.6.6 step 9): kept per source on the month row.
  if (batch.storeReport) {
    const report = { [source.id]: { receivedAt: now.toISOString(), currency: batch.currency, lines: batch.storeReport.lines } };
    await tx
      .insert(businessMonthCloses)
      .values({ companyId, month: batch.storeReport.month, storeReports: report, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [businessMonthCloses.companyId, businessMonthCloses.month],
        set: { storeReports: sql`${businessMonthCloses.storeReports} || ${JSON.stringify(report)}::jsonb`, updatedAt: now },
      });
    // Phase-3 integration, decision 4: a closed month's report books its difference in the first open month.
    const writerMeta = { kind: writer.kind, sourceKeyId, batchKey: batch.batchKey };
    result.ledger.adjusted += await bookBusinessClosedStoreReport(tx, { companyId, source, report: batch.storeReport, currency: batch.currency, writer: writerMeta, now });
  }

  // §6.6.8 source bookkeeping, in the same transaction.
  const { resendFrom, opened } = nextResendFromAfter(source, batch, writer, now);
  // A device batch accepted after a refused one clears the refusal, and one accepted after a failed read of a working key
  // (`read_failed`, a warning on a connected source) clears the warning: the device read its provider again. The pull
  // writes its own status.
  const clearsDeviceProblem = writer.kind === "device"
    && (source.connectionStatus === "error" || (source.connectionStatus === "connected" && source.statusCode === "read_failed"));
  await tx
    .update(businessDataSources)
    .set({
      lastSuccessAt: now,
      lastDataDay: source.lastDataDay !== null && source.lastDataDay > window.to ? source.lastDataDay : window.to,
      ...(source.providerCurrency === null ? { providerCurrency: batch.currency } : {}),
      ...(source.providerTimeZone === null && batch.providerTimeZone ? { providerTimeZone: batch.providerTimeZone } : {}),
      ...(resendFrom !== source.resendFrom ? { resendFrom } : {}),
      ...(clearsDeviceProblem ? { connectionStatus: "connected", statusCode: null, lastError: null } : {}),
      updatedAt: now,
    })
    .where(and(eq(businessDataSources.id, source.id), eq(businessDataSources.companyId, companyId)));
  if (writer.kind === "device") {
    // The device channel's lock order (review 1a decision 5): the source row (locked above), then the setup row, then
    // the key row, as in the check, rotate, cancel and disconnect.
    await tx
      .update(businessDeviceSetups)
      .set({ status: "connected", connectedAt: now, finishedAt: now, updatedAt: now })
      .where(and(
        eq(businessDeviceSetups.companyId, companyId),
        eq(businessDeviceSetups.sourceId, source.id),
        eq(businessDeviceSetups.deviceKeyId, writer.keyId),
        eq(businessDeviceSetups.status, "active"),
      ));
    await tx
      .update(businessSourceKeys)
      .set({ lastUsedAt: now })
      .where(and(eq(businessSourceKeys.id, writer.keyId), eq(businessSourceKeys.companyId, companyId)));
  }
  if (opened !== null) {
    // The batch skipped owed days, so the re-read now starts there: logged like a request (an id and days only, H11), so
    // the source card's re-send progress starts at that day, and with the last skipped day (`to`), so its coverage does
    // not count the days the device has not sent yet (review 1a decision 6).
    await logActivity(tx as unknown as Db, {
      companyId,
      actorType: "system",
      actorId: "business-finance-device",
      action: "business_finance.resend_requested",
      entityType: "business_data_source",
      entityId: source.id,
      details: { sourceId: source.id, from: opened.from, to: opened.to },
    }, publications);
  }

  await logActivity(tx as unknown as Db, {
    companyId,
    actorType: "system",
    actorId: writer.kind === "pull" ? "business-finance-pull" : "business-finance-device",
    action: writer.kind === "pull" ? "business_finance.source_pulled" : "business_finance.device_ingested",
    entityType: "business_data_source",
    entityId: source.id,
    details: {
      sourceId: source.id,
      batchKey: batch.batchKey,
      window,
      // Phase 2: the install days a cohort batch covered (days only, H11).
      ...(plan.cohorts.length > 0 && batch.cohortWindow ? { cohortWindow: { from: batch.cohortWindow.from, to: batch.cohortWindow.to } } : {}),
      counts: { ledger: result.ledger, measures: result.measures, campaigns: result.campaigns, cohorts: result.cohorts, ...(result.attribution ? { attribution: result.attribution } : {}) },
      // Phase-2 integration, decision 3: Adapty rows the new campaigns took over (a count only).
      ...(relinkedRows > 0 ? { relinkedRows } : {}),
      ...(writer.kind === "device" ? { keyFingerprint: writer.keyFingerprint } : {}),
    },
  }, publications);
  return result;
}
