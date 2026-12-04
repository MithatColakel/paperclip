/**
 * Fork (finance): the batch writer's validation and plan (doc/business-finance.md §6.6.3–§6.6.5, §6.6.9), split out of
 * `ingest.ts` so that file stays well under 1,000 lines (rules/pull-request-review.mdc). Pure: no database access.
 *
 * `planBatch` refuses a batch that carries rows its source's service may not write (`BUSINESS_SOURCE_PROVIDES`, 403
 * `source_scope`), checks the window and every row (422 `ingest_rows_invalid` with the first 20 offending indexes) and
 * builds the server-side dedupe keys, each starting with the source id (H5). `ingest.ts` writes the plan, and its
 * device mapping reuses `InvalidRows` and `validateWindow`; `ingestError` builds the coded HttpErrors of both files.
 * Fork (finance) phase 2: `BusinessIngestReplaces` names what a batch replaces in its window (§6.6.4), so the phase-2
 * cohort and funnel batches of an Adapty source never zero its phase-1a rows of the same days, nor the reverse; a row
 * outside what its batch replaces is refused (reason `not_replaced`).
 * Fork (finance) AppsFlyer (doc §8.9): attribution rows (`batch.attribution`) only from a service that provides them,
 * keyed `src:<sourceId>:a:<day>:<hash of agency, media source and campaign>`; `ingest-attribution.ts` writes them.
 */
import { createHash } from "node:crypto";
import type { businessDataSources } from "@paperclipai/db";
import {
  BUSINESS_ACQUISITIONS,
  BUSINESS_ATTRIBUTION_CHANNELS,
  BUSINESS_COHORT_SCOPES,
  BUSINESS_FINANCE_ERROR_CODES,
  BUSINESS_INGEST_LIMITS,
  BUSINESS_LONG_TERM_AGES,
  BUSINESS_MEASURE_METRICS,
  BUSINESS_MEASURE_METRIC_KEYS,
  BUSINESS_RETURN_AGES,
  BUSINESS_SUBSCRIPTION_KINDS,
  MONEY_SCALE,
  addDays,
  businessCategoryMeta,
  centsToUnits,
  dayDiff,
  isBusinessDay,
  isBusinessMonth,
  isBusinessTimeZone,
  normalizeCents,
  type BusinessAcquisition,
  type BusinessAttributionChannel,
  type BusinessCohortScope,
  type BusinessDay,
  type BusinessFinanceErrorCode,
  type BusinessLedgerCategory,
  type BusinessMeasureMetric,
  type BusinessSourceProvision,
  type BusinessSubscriptionKind,
  type NormalizedBusinessBatch,
} from "@paperclipai/shared";
import { HttpError } from "../../errors.js";

type SourceRow = typeof businessDataSources.$inferSelect;

const EXTERNAL_ID_PATTERN = /^[A-Za-z0-9._:-]{1,64}$/;
const COUNTRY_PATTERN = /^[A-Z]{2}$/;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const MAX_INVALID_REPORTED = 20;
const COHORT_AGES: ReadonlySet<number> = new Set<number>([...BUSINESS_RETURN_AGES, ...BUSINESS_LONG_TERM_AGES]);
const SUBSCRIPTION_KINDS: ReadonlySet<string> = new Set(BUSINESS_SUBSCRIPTION_KINDS);
const ACQUISITIONS: ReadonlySet<string> = new Set(BUSINESS_ACQUISITIONS);
const COHORT_SCOPES: ReadonlySet<string> = new Set(BUSINESS_COHORT_SCOPES);
const STORE_REPORT_CATEGORIES: ReadonlySet<string> = new Set(["customers_paid", "store_tax", "refunds", "store_commission"]);

export function ingestError(code: BusinessFinanceErrorCode, message: string, details: Record<string, unknown> = {}): HttpError {
  return new HttpError(BUSINESS_FINANCE_ERROR_CODES[code], message, { code, ...details });
}

// ---------------------------------------------------------------------------
// Validation (§6.6.3, §6.6.4, §6.6.5, §6.6.9)
// ---------------------------------------------------------------------------

type InvalidList = "window" | "batch" | "ledger" | "measures" | "campaigns" | "cohorts" | "storeReport" | "rows" | "attribution" | "keywordRows";
interface InvalidEntry { list: InvalidList; index: number | null; reason: string }

export class InvalidRows {
  readonly entries: InvalidEntry[] = [];
  add(list: InvalidList, index: number | null, reason: string) {
    if (this.entries.length < MAX_INVALID_REPORTED) this.entries.push({ list, index, reason });
    this.count++;
  }
  count = 0;
  throwIfAny() {
    if (this.count === 0) return;
    throw ingestError("ingest_rows_invalid", "The batch has rows outside its window or with invalid values; nothing was written.", {
      invalid: this.entries,
      invalidCount: this.count,
    });
  }
}

interface PlannedLedgerRow {
  key: string;
  day: BusinessDay;
  category: BusinessLedgerCategory;
  amountCents: string;
  subscriptionKind: BusinessSubscriptionKind | null;
  acquisition: BusinessAcquisition | null;
  country: string | null;
  campaignExternalId: string | null;
}
interface PlannedMeasureRow {
  key: string;
  day: BusinessDay;
  metric: BusinessMeasureMetric;
  value: string;
  country: string | null;
  acquisition: BusinessAcquisition | null;
  campaignExternalId: string | null;
}
interface PlannedCohortRow {
  key: string;
  scope: BusinessCohortScope;
  campaignKey: string | null;
  installDay: BusinessDay;
  ageDays: number;
  grossCents: string;
  proceedsCents: string;
  netCents: string;
  paidSubscribers: number | null;
  installs: number | null;
}
interface PlannedCampaign { externalId: string; name: string | null; providerStatus: string | null }
/** Fork (finance) AppsFlyer (doc §8.9): one attribution day row, keyed by its source, day and names. */
export interface PlannedAttributionRow {
  key: string;
  day: BusinessDay;
  mediaSource: string;
  agency: string | null;
  campaign: string | null;
  channel: BusinessAttributionChannel | null;
  installs: number;
  clicks: number;
  impressions: number;
  costCents: string | null;
}
export interface BatchPlan {
  ledger: PlannedLedgerRow[];
  measures: PlannedMeasureRow[];
  campaigns: PlannedCampaign[];
  cohorts: PlannedCohortRow[];
  attribution: PlannedAttributionRow[];
}
const ATTRIBUTION_CHANNELS: ReadonlySet<string> = new Set(BUSINESS_ATTRIBUTION_CHANNELS);
/** Attribution rows one batch may carry: a 31-day window of the largest report (200,000 rows a call, S1). */
export const BUSINESS_ATTRIBUTION_ROWS_LIMIT = 200_000;
const MAX_ATTRIBUTION_COUNT = 2_147_483_647;

/** `src:<sourceId>:a:<day>:<hash>`: the names are hashed, so a long or odd campaign name never shapes the key. */
export function attributionKey(sourceId: string, row: { day: BusinessDay; agency: string | null; mediaSource: string; campaign: string | null }): string {
  const hash = createHash("sha256").update([row.agency ?? "", row.mediaSource, row.campaign ?? ""].join("\u0000")).digest("hex").slice(0, 32);
  return `src:${sourceId}:a:${row.day}:${hash}`;
}
function nameWithin(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && Array.from(value).length <= max;
}

function canonicalCents(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  try {
    return normalizeCents(value);
  } catch {
    return null;
  }
}
function wholeCount(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
  return value;
}
function utcDay(now: Date): BusinessDay {
  return now.toISOString().slice(0, 10);
}

/** A ledger key (§6.6.5). Ad channels key by campaign and country, Adapty by kind, acquisition and country. */
function ledgerKey(sourceId: string, provision: BusinessSourceProvision, row: Omit<PlannedLedgerRow, "key">): string {
  if (provision.campaigns) {
    return `src:${sourceId}:l:${row.day}:${row.category}:${row.campaignExternalId ?? "-"}:${row.country ?? "-"}`;
  }
  return `src:${sourceId}:l:${row.day}:${row.category}:${row.subscriptionKind ?? "-"}:${row.acquisition ?? "-"}:${row.country ?? "-"}`;
}
function measureKey(sourceId: string, row: Omit<PlannedMeasureRow, "key">): string {
  return `src:${sourceId}:m:${row.day}:${row.metric}:${row.campaignExternalId ?? "-"}:${row.country ?? "-"}:${row.acquisition ?? "-"}`;
}
function cohortKey(sourceId: string, row: Omit<PlannedCohortRow, "key">): string {
  return `src:${sourceId}:c:${row.scope}:${row.campaignKey ?? "-"}:${row.installDay}:${row.ageDays}`;
}

export function validateWindow(window: { from: unknown; to: unknown } | undefined, now: Date, invalid: InvalidRows, label: InvalidList, maxDays: number) {
  const from = window?.from;
  const to = window?.to;
  if (!isBusinessDay(from) || !isBusinessDay(to)) {
    invalid.add(label, null, "invalid_day");
    return null;
  }
  if (from > to) invalid.add(label, null, "from_after_to");
  else if (dayDiff(to, from) + 1 > maxDays) invalid.add(label, null, "window_too_long");
  const today = utcDay(now);
  if (to > addDays(today, 1)) invalid.add(label, null, "window_in_future");
  if (from < addDays(today, -BUSINESS_INGEST_LIMITS.maxPastDays)) invalid.add(label, null, "window_too_old");
  return { from, to };
}

/** Ledger and measure rows one batch may carry (§6.6.9); a device batch has its own, larger limits (`ingest.ts`). */
export interface BatchRowLimits { ledger: number; measures: number }
export const BATCH_ROW_LIMITS: BatchRowLimits = { ledger: BUSINESS_INGEST_LIMITS.ledgerRows, measures: BUSINESS_INGEST_LIMITS.measureRows };

// ---------------------------------------------------------------------------
// Fork (finance) phase 2: what a batch replaces in its window (§6.6.4)
// ---------------------------------------------------------------------------

/**
 * Measure metrics that only a batch naming them in `replaces` writes and sets to zero: the app's installs and the
 * install-day counts of the funnel read, and the campaign screens' revenue (phase 2, §8.8.2). Their rows share days
 * with the phase-1a window's rows of the same source, so a window that does not carry them must leave them alone.
 */
export const BUSINESS_SCOPED_MEASURE_METRICS = [
  "installs", "trials_started_by_install", "new_paid_by_install", "screen_revenue_net", "screen_revenue_gross",
  // Fork (finance) plan 2026-12-04 Faz 1: the funnel's trial-step billing and grace exits (the funnel batch replaces them).
  "trial_billing_exits_by_install", "trial_grace_exits_by_install",
] as const satisfies readonly BusinessMeasureMetric[];
const SCOPED_MEASURE_METRICS: ReadonlySet<string> = new Set(BUSINESS_SCOPED_MEASURE_METRICS);

/**
 * What a batch replaces in its window (§6.6.4): ledger rows (when `ledger`) and rows of the listed measure metrics that
 * the batch no longer carries are set to zero. A batch carries only what it replaces. Without `replaces` a batch
 * replaces the ledger and every metric except `BUSINESS_SCOPED_MEASURE_METRICS` (the phase-1a window and the device
 * batches). A cohort batch replaces nothing (`{ ledger: false, measures: [] }`): cohorts are only upserted.
 */
export interface BusinessIngestReplaces {
  ledger: boolean;
  measures: readonly BusinessMeasureMetric[];
  /**
   * Fork (finance) phase-2 integration (decision 2): only these campaign ids' rows of the listed metrics (the screens a
   * screen-revenue batch read): rows of other ids in the window are left alone, and every measure row the batch carries
   * names one of them. Absent = every row of the listed metrics.
   */
  campaignKeys?: readonly string[];
}
export interface ResolvedIngestReplaces {
  ledger: boolean;
  measures: ReadonlySet<BusinessMeasureMetric>;
  /** The batch named what it replaces (`replaces` given). */
  scoped: boolean;
  /** The campaign ids the measure replacement is limited to; null = every row. */
  campaignKeys: ReadonlySet<string> | null;
}
export function resolveIngestReplaces(replaces?: BusinessIngestReplaces): ResolvedIngestReplaces {
  if (!replaces) {
    return {
      ledger: true,
      measures: new Set(BUSINESS_MEASURE_METRIC_KEYS.filter((metric) => !SCOPED_MEASURE_METRICS.has(metric))),
      scoped: false,
      campaignKeys: null,
    };
  }
  return {
    ledger: replaces.ledger,
    measures: new Set(replaces.measures),
    scoped: true,
    campaignKeys: replaces.campaignKeys ? new Set(replaces.campaignKeys) : null,
  };
}

export function planBatch(
  source: SourceRow,
  provision: BusinessSourceProvision,
  batch: NormalizedBusinessBatch,
  now: Date,
  limits: BatchRowLimits = BATCH_ROW_LIMITS,
  replaces?: BusinessIngestReplaces,
): BatchPlan {
  const invalid = new InvalidRows();
  const scopeViolations: string[] = [];
  if (typeof batch.batchKey !== "string" || batch.batchKey.trim() === "" || batch.batchKey.length > 200) invalid.add("batch", null, "batch_key");
  if (typeof batch.currency !== "string" || !CURRENCY_PATTERN.test(batch.currency)) invalid.add("batch", null, "currency");
  if (batch.providerTimeZone !== null && !isBusinessTimeZone(batch.providerTimeZone)) invalid.add("batch", null, "time_zone");
  const window = validateWindow(batch.window, now, invalid, "window", BUSINESS_INGEST_LIMITS.windowMaxDays);
  const ledgerIn = Array.isArray(batch.ledger) ? batch.ledger : [];
  const measuresIn = Array.isArray(batch.measures) ? batch.measures : [];
  const campaignsIn = Array.isArray(batch.campaigns) ? batch.campaigns : [];
  const cohortsIn = Array.isArray(batch.cohorts) ? batch.cohorts : [];
  const attributionIn = Array.isArray(batch.attribution) ? batch.attribution : [];
  if (attributionIn.length > BUSINESS_ATTRIBUTION_ROWS_LIMIT) invalid.add("attribution", null, "too_many_rows");
  if (ledgerIn.length > limits.ledger) invalid.add("ledger", null, "too_many_rows");
  if (measuresIn.length > limits.measures) invalid.add("measures", null, "too_many_rows");
  if (campaignsIn.length > BUSINESS_INGEST_LIMITS.campaignRows) invalid.add("campaigns", null, "too_many_rows");
  if (cohortsIn.length > BUSINESS_INGEST_LIMITS.cohortRows) invalid.add("cohorts", null, "too_many_rows");
  if (batch.storeReport && batch.storeReport.lines.length > BUSINESS_INGEST_LIMITS.storeReportLines) invalid.add("storeReport", null, "too_many_rows");
  invalid.throwIfAny();

  // §6.6.3: one row outside what the service provides refuses the whole batch.
  const allowedLedger = new Set<string>(provision.ledger);
  const allowedMeasures = new Set<string>(provision.measures);
  ledgerIn.forEach((row) => { if (!allowedLedger.has(String(row?.category))) scopeViolations.push("ledger"); });
  measuresIn.forEach((row) => { if (!allowedMeasures.has(String(row?.metric))) scopeViolations.push("measures"); });
  if (campaignsIn.length > 0 && !provision.campaigns) scopeViolations.push("campaigns");
  if (cohortsIn.length > 0 && !provision.cohorts) scopeViolations.push("cohorts");
  if (batch.storeReport && !provision.storeReport) scopeViolations.push("storeReport");
  // Fork (finance) AppsFlyer: attribution rows only from a service that provides them (never Adapty or a device).
  if (attributionIn.length > 0 && !provision.attribution) scopeViolations.push("attribution");
  if (scopeViolations.length > 0) {
    throw ingestError("source_scope", "This source may not write these rows; nothing was written.", {
      lists: Array.from(new Set(scopeViolations)),
    });
  }

  const inWindow = (day: unknown): day is BusinessDay => isBusinessDay(day) && window !== null && day >= window.from && day <= window.to;
  const keys = new Set<string>();
  const plan: BatchPlan = { ledger: [], measures: [], campaigns: [], cohorts: [], attribution: [] };
  // Fork (finance) phase 2: a batch carries only what it replaces, so a row it writes is never zeroed by a later batch of
  // another kind (a window carrying a scoped metric, or a cohort batch carrying ledger rows, is a provider bug).
  const replaced = resolveIngestReplaces(replaces);

  ledgerIn.forEach((row, index) => {
    const category = row.category as BusinessLedgerCategory;
    const meta = businessCategoryMeta(category);
    if (!replaced.ledger) { invalid.add("ledger", index, "not_replaced"); return; }
    if (!inWindow(row.day)) { invalid.add("ledger", index, "day_outside_window"); return; }
    const amount = canonicalCents(row.amountCents);
    if (amount === null) { invalid.add("ledger", index, "amount"); return; }
    const units = centsToUnits(amount);
    if ((meta.sign === -1 && units > 0n) || (meta.sign === 1 && units < 0n)) { invalid.add("ledger", index, "amount_sign"); return; }
    const subscription = meta.subscription === true;
    const kind = row.subscriptionKind ?? null;
    const acquisition = row.acquisition ?? null;
    if ((kind !== null || acquisition !== null) && !subscription) { invalid.add("ledger", index, "subscription_fields"); return; }
    if (kind !== null && !SUBSCRIPTION_KINDS.has(kind)) { invalid.add("ledger", index, "subscription_kind"); return; }
    if (acquisition !== null && !ACQUISITIONS.has(acquisition)) { invalid.add("ledger", index, "acquisition"); return; }
    const country = row.country ?? null;
    if (country !== null && !COUNTRY_PATTERN.test(country)) { invalid.add("ledger", index, "country"); return; }
    const campaignExternalId = row.campaignExternalId ?? null;
    if (campaignExternalId !== null && !EXTERNAL_ID_PATTERN.test(campaignExternalId)) { invalid.add("ledger", index, "campaign_id"); return; }
    if (provision.campaigns && campaignExternalId === null) { invalid.add("ledger", index, "campaign_id_required"); return; }
    const planned = { day: row.day, category, amountCents: amount, subscriptionKind: kind, acquisition, country, campaignExternalId };
    const key = ledgerKey(source.id, provision, planned);
    if (keys.has(key)) { invalid.add("ledger", index, "duplicate_row"); return; }
    keys.add(key);
    plan.ledger.push({ key, ...planned });
  });

  measuresIn.forEach((row, index) => {
    const metric = row.metric as BusinessMeasureMetric;
    const meta = BUSINESS_MEASURE_METRICS[metric];
    if (!replaced.measures.has(metric)) { invalid.add("measures", index, "not_replaced"); return; }
    if (!inWindow(row.day)) { invalid.add("measures", index, "day_outside_window"); return; }
    const value = canonicalCents(row.value);
    if (value === null) { invalid.add("measures", index, "value"); return; }
    const units = centsToUnits(value);
    if (units < 0n || (meta.unit === "count" && units % MONEY_SCALE !== 0n)) { invalid.add("measures", index, "value"); return; }
    const country = row.country ?? null;
    if (country !== null && !COUNTRY_PATTERN.test(country)) { invalid.add("measures", index, "country"); return; }
    const acquisition = row.acquisition ?? null;
    if (acquisition !== null && !ACQUISITIONS.has(acquisition)) { invalid.add("measures", index, "acquisition"); return; }
    const campaignExternalId = row.campaignExternalId ?? null;
    if (campaignExternalId !== null && !EXTERNAL_ID_PATTERN.test(campaignExternalId)) { invalid.add("measures", index, "campaign_id"); return; }
    if (replaced.campaignKeys && (campaignExternalId === null || !replaced.campaignKeys.has(campaignExternalId))) {
      invalid.add("measures", index, "not_replaced");
      return;
    }
    const planned = { day: row.day, metric, value, country, acquisition, campaignExternalId };
    const key = measureKey(source.id, planned);
    if (keys.has(key)) { invalid.add("measures", index, "duplicate_row"); return; }
    keys.add(key);
    plan.measures.push({ key, ...planned });
  });

  const campaignIds = new Set<string>();
  campaignsIn.forEach((row, index) => {
    const externalId = row.externalId;
    if (typeof externalId !== "string" || !EXTERNAL_ID_PATTERN.test(externalId)) { invalid.add("campaigns", index, "campaign_id"); return; }
    const name = typeof row.name === "string" ? row.name.trim() : "";
    if (name.length < 1 || name.length > 200) { invalid.add("campaigns", index, "name"); return; }
    const providerStatus = typeof row.providerStatus === "string" ? row.providerStatus.trim() : null;
    if (providerStatus !== null && (providerStatus.length < 1 || providerStatus.length > 40)) { invalid.add("campaigns", index, "provider_status"); return; }
    if (campaignIds.has(externalId)) { invalid.add("campaigns", index, "duplicate_row"); return; }
    campaignIds.add(externalId);
    plan.campaigns.push({ externalId, name, providerStatus });
  });

  if (cohortsIn.length > 0) {
    const cohortWindow = validateWindow(batch.cohortWindow, now, invalid, "cohorts", BUSINESS_INGEST_LIMITS.maxPastDays + 1);
    cohortsIn.forEach((row, index) => {
      if (!cohortWindow || !isBusinessDay(row.installDay) || row.installDay < cohortWindow.from || row.installDay > cohortWindow.to) {
        invalid.add("cohorts", index, "day_outside_window");
        return;
      }
      if (!COHORT_SCOPES.has(row.scope)) { invalid.add("cohorts", index, "scope"); return; }
      const campaignKey = row.campaignKey ?? null;
      if ((row.scope === "campaign") !== (campaignKey !== null)) { invalid.add("cohorts", index, "campaign_key"); return; }
      if (campaignKey !== null && !EXTERNAL_ID_PATTERN.test(campaignKey)) { invalid.add("cohorts", index, "campaign_key"); return; }
      if (!COHORT_AGES.has(row.ageDays)) { invalid.add("cohorts", index, "age"); return; }
      const gross = canonicalCents(row.grossCents);
      const proceeds = canonicalCents(row.proceedsCents);
      const net = canonicalCents(row.netCents);
      if (gross === null || proceeds === null || net === null
        || centsToUnits(gross) < 0n || centsToUnits(proceeds) < 0n || centsToUnits(net) < 0n) {
        invalid.add("cohorts", index, "amount");
        return;
      }
      const paidSubscribers = row.paidSubscribers === undefined ? null : wholeCount(row.paidSubscribers);
      const installs = row.installs === undefined ? null : wholeCount(row.installs);
      if ((row.paidSubscribers !== undefined && paidSubscribers === null) || (row.installs !== undefined && installs === null)) {
        invalid.add("cohorts", index, "count");
        return;
      }
      const planned = {
        scope: row.scope, campaignKey, installDay: row.installDay, ageDays: row.ageDays,
        grossCents: gross, proceedsCents: proceeds, netCents: net, paidSubscribers, installs,
      };
      const key = cohortKey(source.id, planned);
      if (keys.has(key)) { invalid.add("cohorts", index, "duplicate_row"); return; }
      keys.add(key);
      plan.cohorts.push({ key, ...planned });
    });
  }

  // Fork (finance) AppsFlyer (doc §8.9): counts are whole and non-negative, a cost is canonical cents (null = none).
  attributionIn.forEach((row, index) => {
    if (!inWindow(row.day)) { invalid.add("attribution", index, "day_outside_window"); return; }
    if (!nameWithin(row.mediaSource, 200)) { invalid.add("attribution", index, "media_source"); return; }
    const agency = row.agency ?? null;
    const campaign = row.campaign ?? null;
    if ((agency !== null && !nameWithin(agency, 200)) || (campaign !== null && !nameWithin(campaign, 300))) {
      invalid.add("attribution", index, "name");
      return;
    }
    const channel = row.channel ?? null;
    if (channel !== null && !ATTRIBUTION_CHANNELS.has(channel)) { invalid.add("attribution", index, "channel"); return; }
    const counts = [row.installs, row.clicks, row.impressions].map(wholeCount);
    if (counts.some((count) => count === null || count > MAX_ATTRIBUTION_COUNT)) { invalid.add("attribution", index, "count"); return; }
    const cost = row.costCents === null || row.costCents === undefined ? null : canonicalCents(row.costCents);
    if ((row.costCents !== null && row.costCents !== undefined && cost === null) || (cost !== null && centsToUnits(cost) < 0n)) {
      invalid.add("attribution", index, "amount");
      return;
    }
    const planned = {
      day: row.day, mediaSource: row.mediaSource, agency, campaign, channel,
      installs: counts[0]!, clicks: counts[1]!, impressions: counts[2]!, costCents: cost,
    };
    const key = attributionKey(source.id, planned);
    if (keys.has(key)) { invalid.add("attribution", index, "duplicate_row"); return; }
    keys.add(key);
    plan.attribution.push({ key, ...planned });
  });

  if (batch.storeReport) {
    if (!isBusinessMonth(batch.storeReport.month)) invalid.add("storeReport", null, "month");
    batch.storeReport.lines.forEach((line, index) => {
      const amount = canonicalCents(line.amountCents);
      if (!STORE_REPORT_CATEGORIES.has(line.category) || amount === null) { invalid.add("storeReport", index, "line"); return; }
      if (line.country !== undefined && !COUNTRY_PATTERN.test(line.country)) invalid.add("storeReport", index, "country");
    });
  }

  invalid.throwIfAny();
  return plan;
}
