/**
 * Fork (finance): the ledger reads of Kayıtlar (doc/business-finance.md §6.3.2): the list with its filters, totals
 * and paging, the CSV export, one entry with its history, replacement chain and links, and the virtual daily rows of
 * Paperclip's own AI and agent cost, read from `cost_events` inside the finance time zone's days and never copied
 * into the ledger (H8). The writes (manual entries, voids) are in `ledger-write.ts`, the exchange rates in `fx.ts`.
 *
 * Every query filters by `company_id`, joins included (H5). The list, the totals and the virtual rows are read in
 * one repeatable-read snapshot, so the page and its totals agree. Order: day descending, then `created_at` and `id`
 * descending; a day's virtual AI-cost row comes before that day's ledger rows. The cursor is opaque: base64url of
 * `day|createdAt|id` (the creation time with microseconds), or `day|v|` after a virtual row. Virtual rows cover the
 * complete days of the window (up to `asOfDay`, yesterday in the finance time zone), as the P&L's AI line does.
 * Totals cover the whole filter: voided rows count only in `voidedCount` (whether or not they are listed).
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import {
  assets,
  authUsers,
  businessAreas,
  businessBudgets,
  businessCampaigns,
  businessDataSources,
  businessLedgerEntries,
  costEvents,
  projects,
  roadmapItems,
  type Db,
} from "@paperclipai/db";
import {
  addCents,
  addDays,
  asOfDay,
  budgetForecast,
  businessCategoryMeta,
  businessDayStartUtc,
  businessMonthDays,
  businessMonthFirstDay,
  businessMonthLastDay,
  businessMonthOfDay,
  buildBusinessAgentCostEntry,
  centsToUsd,
  computeProfitAndLoss,
  effectiveBudget,
  effectiveCertainty,
  isBusinessDay,
  normalizeCents,
  sumCents,
  unitsToCents,
  type BusinessAcquisition,
  type BusinessCents,
  type BusinessCertainty,
  type BusinessDay,
  type BusinessEntriesQuery,
  type BusinessEntriesResponse,
  type BusinessLedgerCategory,
  type BusinessLedgerDirection,
  type BusinessLedgerEntryDetail,
  type BusinessLedgerEntryKind,
  type BusinessLedgerEntryView,
  type BusinessLedgerRevision,
  type BusinessSourceMode,
  type BusinessSubscriptionKind,
  type BusinessWriterKind,
  type PnlResult,
} from "@paperclipai/shared";
import { logActivity } from "../activity-log.js";
import { financeError, financeIsUuid, type BusinessFinanceSettingsRow } from "./access.js";
import { normalizeBusinessRate } from "./fx.js";
import { notReplacingSourceRowSql, replacesSourceRowSql } from "./ledger-provenance.js";
import { currentFinanceMonth } from "./settings.js";
import { financeTimeZone, type FinanceDbExecutor } from "./sources.js";

/** Rows `GET /entries?format=csv` writes at most; more set `X-Paperclip-Truncated: true` (§6.3.2). */
export const BUSINESS_ENTRIES_CSV_ROW_LIMIT = 50_000;
/** `corrections=true`: replacement and adjustment rows. */
const CORRECTION_KINDS = ["replacement", "close_adjustment", "prior_period_adjustment"] as const;
/** The source name of the virtual AI-cost rows (`buildBusinessAgentCostEntry`). */
const AGENT_COST_SOURCE_NAME = "Paperclip (otomatik)";
const READ_SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const CHAIN_MAX = 50;

// ---------------------------------------------------------------------------
// Window, cursor and filters
// ---------------------------------------------------------------------------

export interface BusinessEntriesWindow {
  /** The month asked for (or the current month by default); null for a `from`–`to` range. */
  month: string | null;
  from: BusinessDay;
  to: BusinessDay;
  asOfDay: BusinessDay;
  timeZone: string;
  /** The virtual AI-cost rows' days: `from` … min(`to`, `asOfDay`); none when `agentTo` is before `from`. */
  agentTo: BusinessDay;
}

/**
 * The days a Kayıtlar query covers: a month (default the current month of the finance time zone) is its whole
 * calendar, so a row the owner typed for today or later shows at once; a `from`–`to` range (at most 92 days, checked
 * by the schema) as given. The virtual AI-cost rows stop at `asOfDay`, the last complete day.
 */
export function resolveEntriesWindow(
  query: Pick<BusinessEntriesQuery, "month" | "from" | "to">,
  settings: Pick<BusinessFinanceSettingsRow, "timeZone"> | null,
  now: Date,
): BusinessEntriesWindow {
  const timeZone = financeTimeZone(settings);
  const asOf = asOfDay(now, timeZone);
  let month: string | null = null;
  let from: BusinessDay;
  let to: BusinessDay;
  if (query.from && query.to) {
    from = query.from;
    to = query.to;
  } else {
    month = query.month ?? currentFinanceMonth(settings, now);
    from = businessMonthFirstDay(month);
    to = businessMonthLastDay(month);
  }
  return { month, from, to, asOfDay: asOf, timeZone, agentTo: to < asOf ? to : asOf };
}

export type BusinessEntriesCursor =
  | { kind: "ledger"; day: BusinessDay; createdAt: string; id: string }
  | { kind: "virtual"; day: BusinessDay };

const CURSOR_CREATED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

export function encodeEntriesCursor(cursor: BusinessEntriesCursor): string {
  const text = cursor.kind === "virtual" ? `${cursor.day}|v|` : `${cursor.day}|${cursor.createdAt}|${cursor.id}`;
  return Buffer.from(text, "utf8").toString("base64url");
}

/** The opaque cursor of `GET /entries`; anything else answers 400 `invalid_query`. */
export function decodeEntriesCursor(value: string): BusinessEntriesCursor {
  const invalid = () => financeError("invalid_query", "cursor is not valid", { field: "cursor" });
  if (!/^[A-Za-z0-9_-]{1,300}$/.test(value)) throw invalid();
  const parts = Buffer.from(value, "base64url").toString("utf8").split("|");
  if (parts.length !== 3 || !isBusinessDay(parts[0])) throw invalid();
  const [day, middle, id] = parts as [string, string, string];
  if (middle === "v" && id === "") return { kind: "virtual", day };
  if (!CURSOR_CREATED_AT.test(middle) || !financeIsUuid(id)) throw invalid();
  return { kind: "ledger", day, createdAt: middle, id: id.toLowerCase() };
}

/**
 * What `sourceId` selects: a pull or device source its own rows and the replacements of them (a corrected source
 * figure); the manual expense or income source the rows a person typed in that direction (manual rows carry no source
 * id, §2.3.5), but not a replacement of a source's row; the Paperclip cost source only the virtual AI-cost rows. So the
 * manual filter lists exactly what Kaynaklar's manual cards count (decision 8 of the phase-1b integration, 2026-11-29,
 * `ledger-provenance.ts`). An unknown id, or another company's, selects nothing.
 */
type SourceScope =
  | { kind: "rows"; sourceId: string }
  | { kind: "manual"; direction: BusinessLedgerDirection }
  | { kind: "internal" };

async function resolveSourceScope(executor: FinanceDbExecutor, companyId: string, sourceId: string | undefined): Promise<SourceScope | null> {
  if (!sourceId) return null;
  const [source] = await executor
    .select({ id: businessDataSources.id, mode: businessDataSources.mode, service: businessDataSources.service })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, sourceId)));
  if (!source) return { kind: "rows", sourceId };
  if (source.mode === "manual") return { kind: "manual", direction: source.service === "manual_income" ? "income" : "expense" };
  if (source.mode === "internal") return { kind: "internal" };
  return { kind: "rows", sourceId: source.id };
}

/** The filter of the ledger rows, without the voided rule and the cursor (the totals cover the whole filter). */
function entryConditions(companyId: string, query: BusinessEntriesQuery, window: BusinessEntriesWindow, scope: SourceScope | null): SQL[] {
  const t = businessLedgerEntries;
  const list: SQL[] = [eq(t.companyId, companyId), gte(t.day, window.from), lte(t.day, window.to)];
  if (query.direction) list.push(eq(t.direction, query.direction));
  if (query.corrections) list.push(inArray(t.entryKind, [...CORRECTION_KINDS]));
  if (query.category) list.push(inArray(t.category, query.category));
  if (query.areaId) list.push(eq(t.areaId, query.areaId));
  if (query.projectId === "shared") list.push(isNull(t.projectId));
  else if (query.projectId) list.push(eq(t.projectId, query.projectId));
  if (scope?.kind === "rows") list.push(or(eq(t.sourceId, scope.sourceId), replacesSourceRowSql(scope.sourceId))!);
  else if (scope?.kind === "manual") list.push(eq(t.writerKind, "user"), eq(t.direction, scope.direction), notReplacingSourceRowSql());
  else if (scope?.kind === "internal") list.push(sql`false`);
  if (query.estimatedOnly) list.push(or(eq(t.certainty, "estimated"), eq(t.fxEstimated, true))!);
  // Review 1b #16: only the rows priced with a last-known rate, the ones the "son bilinen kurla" attention item counts.
  if (query.fxEstimatedOnly) list.push(eq(t.fxEstimated, true));
  return list;
}

/**
 * The virtual AI-cost rows are expenses of no category, area or product (shared), always final, never corrections
 * and never priced with a last-known rate (they are in dollars): a filter that rules those out hides them, and
 * `includeAgentCost=false` does too.
 */
function agentCostIncluded(query: BusinessEntriesQuery, scope: SourceScope | null): boolean {
  if (query.includeAgentCost === "false") return false;
  if (query.direction === "income" || query.corrections || query.category || query.areaId || query.estimatedOnly) return false;
  if (query.fxEstimatedOnly) return false;
  if (query.projectId !== undefined && query.projectId !== "shared") return false;
  return scope === null || scope.kind === "internal";
}

// ---------------------------------------------------------------------------
// Virtual AI-cost rows (H8)
// ---------------------------------------------------------------------------

/**
 * Paperclip's own AI and agent cost per day of the finance time zone, `firstDay` … `lastDay`, newest first: one entry
 * per day that has cost events (the same days the Kaynaklar card counts). The day boundaries are computed with `Intl`
 * and passed as instants, so the database never needs the zone name.
 */
export async function loadBusinessAgentCostDays(
  executor: FinanceDbExecutor,
  companyId: string,
  timeZone: string,
  firstDay: BusinessDay,
  lastDay: BusinessDay,
): Promise<Array<{ day: BusinessDay; usdCents: BusinessCents }>> {
  if (firstDay > lastDay) return [];
  const days: BusinessDay[] = [];
  for (let day = firstDay; day <= lastDay; day = addDays(day, 1)) days.push(day);
  const starts = days.map((day) => businessDayStartUtc(day, timeZone));
  const end = businessDayStartUtc(addDays(lastDay, 1), timeZone);
  const thresholds = sql.join(starts.map((start) => sql`${start.toISOString()}::timestamptz`), sql`, `);
  const buckets = await executor
    .select({
      bucket: sql<number>`width_bucket(${costEvents.occurredAt}, array[${thresholds}])`,
      usdCents: sql<string>`coalesce(sum(${costEvents.costCents}), 0)::text`,
    })
    .from(costEvents)
    .where(and(
      eq(costEvents.companyId, companyId),
      gte(costEvents.occurredAt, starts[0]!),
      sql`${costEvents.occurredAt} < ${end.toISOString()}::timestamptz`,
    ))
    .groupBy(sql`1`);
  return buckets
    .map((bucket) => ({ day: days[Number(bucket.bucket) - 1], usdCents: normalizeCents(bucket.usdCents) }))
    .filter((entry): entry is { day: BusinessDay; usdCents: BusinessCents } => entry.day !== undefined)
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
}

// ---------------------------------------------------------------------------
// Entry views (§6.3.2 BusinessLedgerEntryView)
// ---------------------------------------------------------------------------

const ENTRY_VIEW_COLUMNS = {
  id: businessLedgerEntries.id,
  day: businessLedgerEntries.day,
  direction: businessLedgerEntries.direction,
  category: businessLedgerEntries.category,
  entryKind: businessLedgerEntries.entryKind,
  areaId: businessLedgerEntries.areaId,
  areaName: businessAreas.name,
  projectId: businessLedgerEntries.projectId,
  projectName: projects.name,
  roadmapItemId: businessLedgerEntries.roadmapItemId,
  roadmapTitle: roadmapItems.title,
  businessCampaignId: businessLedgerEntries.businessCampaignId,
  campaignName: businessCampaigns.name,
  country: businessLedgerEntries.country,
  subscriptionKind: businessLedgerEntries.subscriptionKind,
  acquisition: businessLedgerEntries.acquisition,
  sourceId: businessLedgerEntries.sourceId,
  sourceName: businessDataSources.name,
  sourceMode: businessDataSources.mode,
  amountCents: businessLedgerEntries.amountCents,
  currency: businessLedgerEntries.currency,
  fxRate: businessLedgerEntries.fxRate,
  fxEstimated: businessLedgerEntries.fxEstimated,
  usdCents: businessLedgerEntries.usdCents,
  certainty: businessLedgerEntries.certainty,
  vendor: businessLedgerEntries.vendor,
  note: businessLedgerEntries.note,
  attachmentAssetId: businessLedgerEntries.attachmentAssetId,
  attachmentFilename: assets.originalFilename,
  attachmentContentType: assets.contentType,
  recurring: businessLedgerEntries.recurring,
  enteredByUserId: businessLedgerEntries.enteredByUserId,
  writerKind: businessLedgerEntries.writerKind,
  revision: businessLedgerEntries.revision,
  firstReceivedAt: businessLedgerEntries.firstReceivedAt,
  voidedAt: businessLedgerEntries.voidedAt,
  voidReason: businessLedgerEntries.voidReason,
  replacesEntryId: businessLedgerEntries.replacesEntryId,
  adjustsMonth: businessLedgerEntries.adjustsMonth,
  /** The creation time with microseconds (the cursor compares it exactly). */
  createdAtText: sql<string>`to_char(${businessLedgerEntries.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
};

/** The view's columns with every link joined inside the entry's own company (H5). */
function selectEntryViews(executor: FinanceDbExecutor) {
  const t = businessLedgerEntries;
  return executor
    .select(ENTRY_VIEW_COLUMNS)
    .from(t)
    .leftJoin(businessAreas, and(eq(businessAreas.id, t.areaId), eq(businessAreas.companyId, t.companyId)))
    .leftJoin(projects, and(eq(projects.id, t.projectId), eq(projects.companyId, t.companyId)))
    .leftJoin(roadmapItems, and(eq(roadmapItems.id, t.roadmapItemId), eq(roadmapItems.companyId, t.companyId)))
    .leftJoin(businessCampaigns, and(eq(businessCampaigns.id, t.businessCampaignId), eq(businessCampaigns.companyId, t.companyId)))
    .leftJoin(businessDataSources, and(eq(businessDataSources.id, t.sourceId), eq(businessDataSources.companyId, t.companyId)))
    .leftJoin(assets, and(eq(assets.id, t.attachmentAssetId), eq(assets.companyId, t.companyId)));
}
type EntryViewRow = Awaited<ReturnType<typeof selectEntryViews>>[number];

const ENTRY_ORDER = [desc(businessLedgerEntries.day), desc(businessLedgerEntries.createdAt), desc(businessLedgerEntries.id)];

function toEntryView(row: EntryViewRow, replacedByEntryId: string | null, enteredByName: string | null): BusinessLedgerEntryView {
  const category = row.category as BusinessLedgerCategory;
  const certainty = row.certainty as BusinessCertainty;
  return {
    id: row.id,
    day: row.day,
    direction: row.direction as BusinessLedgerDirection,
    category,
    pnlGroup: businessCategoryMeta(category).pnlGroup,
    entryKind: row.entryKind as BusinessLedgerEntryKind,
    area: row.areaId && row.areaName !== null ? { id: row.areaId, name: row.areaName } : null,
    project: row.projectId && row.projectName !== null ? { id: row.projectId, name: row.projectName } : null,
    roadmapItem: row.roadmapItemId && row.roadmapTitle !== null ? { id: row.roadmapItemId, title: row.roadmapTitle } : null,
    campaign: row.businessCampaignId && row.campaignName !== null ? { id: row.businessCampaignId, name: row.campaignName } : null,
    country: row.country,
    subscriptionKind: row.subscriptionKind as BusinessSubscriptionKind | null,
    acquisition: row.acquisition as BusinessAcquisition | null,
    source: row.sourceId && row.sourceName !== null
      ? { id: row.sourceId, name: row.sourceName, mode: row.sourceMode as BusinessSourceMode }
      : null,
    amountCents: normalizeCents(row.amountCents),
    currency: row.currency,
    fxRate: normalizeBusinessRate(row.fxRate),
    fxEstimated: row.fxEstimated,
    usdCents: normalizeCents(row.usdCents),
    certainty,
    effectiveCertainty: effectiveCertainty({ fxEstimated: row.fxEstimated, certainty }),
    vendor: row.vendor,
    note: row.note,
    // Asset ids appear only in these owner-only responses (§6.3.2, §13.4).
    attachment: row.attachmentAssetId && row.attachmentContentType !== null
      ? { assetId: row.attachmentAssetId, filename: row.attachmentFilename ?? "", contentType: row.attachmentContentType }
      : null,
    recurring: row.recurring,
    enteredBy: row.enteredByUserId ? { userId: row.enteredByUserId, name: enteredByName ?? row.enteredByUserId } : null,
    writerKind: row.writerKind as BusinessWriterKind,
    revision: row.revision,
    firstReceivedAt: row.firstReceivedAt.toISOString(),
    voidedAt: row.voidedAt ? row.voidedAt.toISOString() : null,
    voidReason: row.voidReason,
    replacesEntryId: row.replacesEntryId,
    replacedByEntryId,
    adjustsMonth: row.adjustsMonth,
  };
}

/** Names of the people who typed rows (instance-level user rows, read by id only). */
async function userNames(executor: FinanceDbExecutor, userIds: Iterable<string | null>): Promise<Map<string, string>> {
  const ids = [...new Set([...userIds].filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Map();
  const rows = await executor.select({ id: authUsers.id, name: authUsers.name }).from(authUsers).where(inArray(authUsers.id, ids));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** Views of joined rows, with the row that replaced each one (if any) and the names of the people who typed them. */
async function finishEntryViews(executor: FinanceDbExecutor, companyId: string, rows: readonly EntryViewRow[]): Promise<BusinessLedgerEntryView[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const replacements = await executor
    .select({ id: businessLedgerEntries.id, replacesEntryId: businessLedgerEntries.replacesEntryId })
    .from(businessLedgerEntries)
    .where(and(eq(businessLedgerEntries.companyId, companyId), inArray(businessLedgerEntries.replacesEntryId, ids)));
  const replacedBy = new Map<string, string>();
  for (const replacement of replacements) {
    if (replacement.replacesEntryId && !replacedBy.has(replacement.replacesEntryId)) replacedBy.set(replacement.replacesEntryId, replacement.id);
  }
  const names = await userNames(executor, rows.map((row) => row.enteredByUserId));
  return rows.map((row) => toEntryView(row, replacedBy.get(row.id) ?? null, row.enteredByUserId ? names.get(row.enteredByUserId) ?? null : null));
}

/** One entry's view (company-scoped; 404 `not_found` for a missing or another company's entry). */
export async function loadBusinessEntryView(executor: FinanceDbExecutor, companyId: string, entryId: string): Promise<BusinessLedgerEntryView> {
  const rows = await selectEntryViews(executor).where(and(eq(businessLedgerEntries.companyId, companyId), eq(businessLedgerEntries.id, entryId)));
  if (rows.length === 0) throw financeError("not_found", "Kayıt bulunamadı");
  const [view] = await finishEntryViews(executor, companyId, rows);
  return view!;
}

// ---------------------------------------------------------------------------
// GET /entries
// ---------------------------------------------------------------------------

export interface ListBusinessEntriesInput {
  companyId: string;
  settings: BusinessFinanceSettingsRow | null;
  query: BusinessEntriesQuery;
  cursor: BusinessEntriesCursor | null;
  now: Date;
}

type MergedItem =
  | { kind: "ledger"; row: EntryViewRow }
  | { kind: "virtual"; day: BusinessDay; usdCents: BusinessCents };

/** Ledger rows (newest first) and virtual rows (newest first) in one order: a day's virtual row comes first. */
function mergeEntries(
  ledger: readonly EntryViewRow[],
  virtual: ReadonlyArray<{ day: BusinessDay; usdCents: BusinessCents }>,
  take: number,
): { items: MergedItem[]; more: boolean } {
  const items: MergedItem[] = [];
  let i = 0;
  let j = 0;
  while (items.length < take && (i < ledger.length || j < virtual.length)) {
    const row = ledger[i];
    const day = virtual[j];
    if (day && (!row || day.day >= row.day)) {
      items.push({ kind: "virtual", day: day.day, usdCents: day.usdCents });
      j++;
    } else {
      items.push({ kind: "ledger", row: row! });
      i++;
    }
  }
  return { items, more: i < ledger.length || j < virtual.length };
}

function cursorOf(item: MergedItem): BusinessEntriesCursor {
  return item.kind === "virtual"
    ? { kind: "virtual", day: item.day }
    : { kind: "ledger", day: item.row.day, createdAt: item.row.createdAtText, id: item.row.id };
}

/** Ledger rows after the cursor in the list order. */
function ledgerAfter(cursor: BusinessEntriesCursor | null): SQL[] {
  if (!cursor) return [];
  const t = businessLedgerEntries;
  // A day's virtual row comes before that day's ledger rows, so after it come all of them.
  if (cursor.kind === "virtual") return [lte(t.day, cursor.day)];
  return [sql`(${t.day}, ${t.createdAt}, ${t.id}) < (${cursor.day}::date, ${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`];
}

/**
 * `GET /entries` (owner, §6.3.2): one page of the filter (`limit`, default 50) after the cursor, the totals of the
 * whole filter and the next cursor. Voided rows are listed only with `includeVoided=true`.
 */
export async function listBusinessEntries(db: Db, input: ListBusinessEntriesInput): Promise<BusinessEntriesResponse> {
  const { companyId, query, cursor } = input;
  const window = resolveEntriesWindow(query, input.settings, input.now);
  const t = businessLedgerEntries;
  return db.transaction(async (tx) => {
    const scope = await resolveSourceScope(tx, companyId, query.sourceId);
    const conditions = entryConditions(companyId, query, window, scope);
    const listed = query.includeVoided ? [] : [isNull(t.voidedAt)];
    const ledger = await selectEntryViews(tx)
      .where(and(...conditions, ...listed, ...ledgerAfter(cursor)))
      .orderBy(...ENTRY_ORDER)
      .limit(query.limit + 1);
    const agentDays = agentCostIncluded(query, scope)
      ? await loadBusinessAgentCostDays(tx, companyId, window.timeZone, window.from, window.agentTo)
      : [];
    const [aggregate] = await tx
      .select({
        active: sql<number>`(count(*) filter (where ${t.voidedAt} is null))::int`,
        voided: sql<number>`(count(*) filter (where ${t.voidedAt} is not null))::int`,
        income: sql<string>`coalesce(sum(${t.usdCents}) filter (where ${t.voidedAt} is null and ${t.direction} = 'income'), 0)::text`,
        expense: sql<string>`coalesce(sum(${t.usdCents}) filter (where ${t.voidedAt} is null and ${t.direction} = 'expense'), 0)::text`,
        estimated: sql<number>`(count(*) filter (where ${t.voidedAt} is null and (${t.certainty} = 'estimated' or ${t.fxEstimated})))::int`,
      })
      .from(t)
      .where(and(...conditions));
    const pageAgentDays = cursor ? agentDays.filter((entry) => entry.day < cursor.day) : agentDays;
    const { items, more } = mergeEntries(ledger, pageAgentDays, query.limit);
    const ledgerViews = await finishEntryViews(tx, companyId, items.flatMap((item) => (item.kind === "ledger" ? [item.row] : [])));
    const byId = new Map(ledgerViews.map((view) => [view.id, view]));
    const entries = items.map((item) => (item.kind === "virtual" ? buildBusinessAgentCostEntry(item.day, item.usdCents) : byId.get(item.row.id)!));
    const last = items[items.length - 1];
    const voided = Number(aggregate?.voided ?? 0);
    return {
      month: window.month,
      from: window.from,
      to: window.to,
      totals: {
        count: Number(aggregate?.active ?? 0) + (query.includeVoided ? voided : 0) + agentDays.length,
        incomeCents: normalizeCents(aggregate?.income ?? "0"),
        expenseCents: addCents(aggregate?.expense ?? "0", sumCents(agentDays.map((entry) => entry.usdCents))),
        estimatedCount: Number(aggregate?.estimated ?? 0),
        voidedCount: voided,
      },
      entries,
      nextCursor: more && last ? encodeEntriesCursor(cursorOf(last)) : null,
    };
  }, READ_SNAPSHOT);
}

// ---------------------------------------------------------------------------
// GET /entries?format=csv
// ---------------------------------------------------------------------------

/** Fixed columns (§6.3.2); amounts in major units with "." (the currency's for `amount`, dollars for `usd`). */
export const BUSINESS_ENTRIES_CSV_COLUMNS = [
  "day", "direction", "category", "area", "product", "campaign", "ad_campaign", "country", "kind", "acquisition",
  "source", "amount", "currency", "rate", "usd", "certainty", "vendor", "note", "voided",
] as const;

/** RFC 4180 quoting. */
function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
/**
 * A text value (names, vendor, note: typed by people, and a product name any agent of the company may rename): one
 * that a spreadsheet would read as a formula gets a leading apostrophe. Amounts are written by the server and stay
 * numbers.
 */
function csvText(value: string | null | undefined): string {
  if (!value) return "";
  return csvField(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);
}
/** Cents → major units, exact, with at least two decimals ("4410.0000000" → "44.10"). */
function centsToMajorText(cents: BusinessCents): string {
  const text = centsToUsd(cents);
  const [whole, fraction = ""] = text.split(".");
  const kept = fraction.replace(/0+$/, "");
  return `${whole}.${kept.length >= 2 ? kept : kept.padEnd(2, "0")}`;
}

export interface ExportBusinessEntriesInput {
  companyId: string;
  userId: string;
  settings: BusinessFinanceSettingsRow | null;
  query: BusinessEntriesQuery;
  now: Date;
  /** Tests lower it; `BUSINESS_ENTRIES_CSV_ROW_LIMIT` otherwise. */
  rowLimit?: number;
}

export interface BusinessEntriesCsv {
  body: string;
  filename: string;
  rowCount: number;
  truncated: boolean;
}

/** The filters an export ran with, for its activity row: ids, keys, days and switches only (no amounts or names, H11). */
function exportFilters(query: BusinessEntriesQuery): Record<string, unknown> {
  const filters: Record<string, unknown> = {};
  for (const key of ["from", "to", "direction", "category", "areaId", "projectId", "sourceId", "includeAgentCost"] as const) {
    if (query[key] !== undefined) filters[key] = query[key];
  }
  for (const key of ["corrections", "estimatedOnly", "fxEstimatedOnly", "includeVoided"] as const) {
    if (query[key] !== undefined) filters[key] = true;
  }
  return filters;
}

/**
 * `GET /entries?format=csv` (owner, §6.3.2): every row of the filter in the list order (cursor and limit ignored), the
 * virtual AI-cost rows included, at most `rowLimit` rows (`truncated` when cut). UTF-8 with a byte-order mark (so a
 * spreadsheet reads Turkish letters) and CRLF lines. Writes `business_finance.entries_exported { month, rowCount,
 * truncated, filters }`.
 */
export async function exportBusinessEntries(db: Db, input: ExportBusinessEntriesInput): Promise<BusinessEntriesCsv> {
  const { companyId, query } = input;
  const limit = input.rowLimit ?? BUSINESS_ENTRIES_CSV_ROW_LIMIT;
  const window = resolveEntriesWindow(query, input.settings, input.now);
  const t = businessLedgerEntries;
  const { lines, truncated } = await db.transaction(async (tx) => {
    const scope = await resolveSourceScope(tx, companyId, query.sourceId);
    const conditions = entryConditions(companyId, query, window, scope);
    const listed = query.includeVoided ? [] : [isNull(t.voidedAt)];
    const ledger = await selectEntryViews(tx)
      .where(and(...conditions, ...listed))
      .orderBy(...ENTRY_ORDER)
      .limit(limit + 1);
    const agentDays = agentCostIncluded(query, scope)
      ? await loadBusinessAgentCostDays(tx, companyId, window.timeZone, window.from, window.agentTo)
      : [];
    const { items, more } = mergeEntries(ledger, agentDays, limit);
    const names = await userNames(tx, ledger.map((row) => row.enteredByUserId));
    const rows = items.map((item) => {
      if (item.kind === "virtual") {
        const usd = centsToMajorText(item.usdCents);
        return [item.day, "expense", "ai_agents", "", "", "", "", "", "", "", csvText(AGENT_COST_SOURCE_NAME), usd, "USD", "1", usd, "final", "", "", ""];
      }
      const row = item.row;
      const typedBy = row.writerKind === "user" && row.enteredByUserId ? `Elle · ${names.get(row.enteredByUserId) ?? row.enteredByUserId}` : null;
      return [
        row.day,
        row.direction,
        row.category,
        csvText(row.areaName),
        csvText(row.projectName),
        csvText(row.roadmapTitle),
        csvText(row.campaignName),
        row.country ?? "",
        row.subscriptionKind ?? "",
        row.acquisition ?? "",
        csvText(row.sourceName ?? typedBy),
        centsToMajorText(normalizeCents(row.amountCents)),
        row.currency,
        normalizeBusinessRate(row.fxRate),
        centsToMajorText(normalizeCents(row.usdCents)),
        effectiveCertainty({ fxEstimated: row.fxEstimated, certainty: row.certainty as BusinessCertainty }),
        csvText(row.vendor),
        csvText(row.note),
        row.voidedAt ? row.voidedAt.toISOString() : "",
      ];
    });
    return { lines: rows.map((fields) => fields.join(",")), truncated: more };
  }, READ_SNAPSHOT);
  await logActivity(db, {
    companyId,
    actorType: "user",
    actorId: input.userId,
    action: "business_finance.entries_exported",
    entityType: "business_ledger_entry",
    entityId: companyId,
    details: { month: window.month, rowCount: lines.length, truncated, filters: exportFilters(query) },
  });
  const period = window.month ?? `${window.from}_${window.to}`;
  return {
    body: `﻿${[BUSINESS_ENTRIES_CSV_COLUMNS.join(","), ...lines].join("\r\n")}\r\n`,
    filename: `finans-kayitlar-${period}.csv`,
    rowCount: lines.length,
    truncated,
  };
}

// ---------------------------------------------------------------------------
// GET /entries/:entryId
// ---------------------------------------------------------------------------

/** The ids of an entry's replacement chain, oldest first, the entry included; [] when nothing replaced it or it replaced nothing. */
async function replacementChainIds(executor: FinanceDbExecutor, companyId: string, entry: { id: string; replacesEntryId: string | null }): Promise<string[]> {
  const t = businessLedgerEntries;
  const seen = new Set<string>([entry.id]);
  const before: string[] = [];
  let previous = entry.replacesEntryId;
  while (previous && !seen.has(previous) && before.length < CHAIN_MAX) {
    seen.add(previous);
    before.push(previous);
    const [row] = await executor.select({ replacesEntryId: t.replacesEntryId }).from(t).where(and(eq(t.companyId, companyId), eq(t.id, previous)));
    previous = row?.replacesEntryId ?? null;
  }
  const after: string[] = [];
  let current = entry.id;
  while (after.length < CHAIN_MAX) {
    const [next] = await executor
      .select({ id: t.id })
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.replacesEntryId, current)))
      .orderBy(asc(t.createdAt), asc(t.id))
      .limit(1);
    if (!next || seen.has(next.id)) break;
    seen.add(next.id);
    after.push(next.id);
    current = next.id;
  }
  if (before.length === 0 && after.length === 0) return [];
  return [...before.reverse(), entry.id, ...after];
}

/** The month total of a category's P&L line (§4.1), read from the shared rule's result. */
function pnlCategoryCents(pnl: PnlResult, category: BusinessLedgerCategory): BusinessCents {
  switch (category) {
    case "customers_paid": return pnl.income.customersPaidCents;
    case "store_tax": return pnl.income.storeTaxCents;
    case "refunds": return pnl.income.refundsCents;
    case "store_commission": return pnl.income.storeCommissionCents;
    case "in_app_ads": return pnl.income.inAppAdsCents;
    case "other_income": return pnl.income.otherIncomeCents;
    default: {
      const lines = pnl.expense.groups.flatMap((group) => group.lines);
      const own = category === "ad_spend"
        ? lines.filter((line) => line.key === "ad_spend" || line.key.startsWith("ad_spend:"))
        : lines.filter((line) => line.key === category);
      return sumCents(own.map((line) => line.cents));
    }
  }
}

/**
 * `links` of `GET /entries/:entryId`: the area's plan (`effectiveBudget`, §4.3 item 1) and spend (`budgetForecast`)
 * in the entry's month, null when the entry has no area or the area no plan that month; and the entry's P&L line with
 * its category's month total from `computeProfitAndLoss` (§4.1, the days 1 … min(last day, asOfDay); salaries and
 * fixed costs counted here even while their switch keeps them out of the P&L).
 */
async function entryLinks(
  executor: FinanceDbExecutor,
  companyId: string,
  entry: { day: BusinessDay; category: BusinessLedgerCategory; areaId: string | null },
  settings: BusinessFinanceSettingsRow | null,
  now: Date,
): Promise<BusinessLedgerEntryDetail["links"]> {
  const t = businessLedgerEntries;
  const asOf = asOfDay(now, financeTimeZone(settings));
  const month = businessMonthOfDay(entry.day);
  const view = businessMonthDays(month, asOf);
  const inView = view.throughDay === null ? [sql`false`] : [gte(t.day, view.firstDay), lte(t.day, view.throughDay)];
  let areaBudget: BusinessLedgerEntryDetail["links"]["areaBudget"] = null;
  if (entry.areaId) {
    const budgets = await executor
      .select({
        id: businessBudgets.id,
        areaId: businessBudgets.areaId,
        month: businessBudgets.month,
        amountCents: businessBudgets.amountCents,
        status: businessBudgets.status,
        decidedAt: businessBudgets.decidedAt,
      })
      .from(businessBudgets)
      .where(and(
        eq(businessBudgets.companyId, companyId),
        eq(businessBudgets.areaId, entry.areaId),
        eq(businessBudgets.status, "approved"),
        lte(businessBudgets.month, month),
      ));
    const plan = effectiveBudget(entry.areaId, month, budgets.map((budget) => ({
      id: budget.id,
      areaId: budget.areaId,
      month: budget.month,
      amountCents: budget.amountCents,
      status: "approved" as const,
      decidedAt: budget.decidedAt ? budget.decidedAt.toISOString() : null,
    })));
    if (plan) {
      const days = await executor
        .select({ day: t.day, usdCents: sql<string>`coalesce(sum(${t.usdCents}), 0)::text` })
        .from(t)
        .where(and(eq(t.companyId, companyId), eq(t.areaId, entry.areaId), isNull(t.voidedAt), ...inView))
        .groupBy(t.day);
      const spent = budgetForecast({ month, asOfDay: asOf, dataThroughDay: asOf, rows: days });
      areaBudget = { month, planCents: plan.amountCents, spentCents: spent.spentCents };
    }
  }
  const meta = businessCategoryMeta(entry.category);
  const totals = await executor
    .select({
      areaId: t.areaId,
      projectId: t.projectId,
      subscriptionKind: t.subscriptionKind,
      acquisition: t.acquisition,
      certainty: t.certainty,
      fxEstimated: t.fxEstimated,
      usdCents: sql<string>`coalesce(sum(${t.usdCents}), 0)::text`,
    })
    .from(t)
    .where(and(eq(t.companyId, companyId), eq(t.category, entry.category), isNull(t.voidedAt), ...inView))
    .groupBy(t.areaId, t.projectId, t.subscriptionKind, t.acquisition, t.certainty, t.fxEstimated);
  const pnl = computeProfitAndLoss({
    month,
    asOfDay: asOf,
    incomeBasis: settings?.incomeBasis === "gross" ? "gross" : "net",
    includeSalaries: true,
    includeFixedCosts: true,
    rows: totals.map((row) => ({
      day: view.firstDay,
      direction: meta.direction,
      category: entry.category,
      usdCents: row.usdCents,
      projectId: row.projectId,
      areaId: row.areaId,
      subscriptionKind: row.subscriptionKind as BusinessSubscriptionKind | null,
      acquisition: row.acquisition as BusinessAcquisition | null,
      effectiveCertainty: effectiveCertainty({ fxEstimated: row.fxEstimated, certainty: row.certainty as BusinessCertainty }),
    })),
    aiCostCents: unitsToCents(0n),
  });
  return { areaBudget, pnlLine: { group: meta.pnlGroup, label: meta.tr, monthCents: pnlCategoryCents(pnl, entry.category) } };
}

/**
 * `GET /entries/:entryId` (owner, §6.3.2): the view plus `history` (the previous values in `revision_history`,
 * oldest first), the replacement chain (oldest first, this entry included; [] without one) and the links.
 * 404 `not_found` for a missing or another company's entry. Virtual AI-cost rows have no detail (their id is not a
 * uuid; the route answers 404 before any read).
 */
export async function getBusinessEntryDetail(
  db: Db,
  input: { companyId: string; entryId: string; settings: BusinessFinanceSettingsRow | null; now: Date },
): Promise<BusinessLedgerEntryDetail> {
  const { companyId, entryId } = input;
  const t = businessLedgerEntries;
  return db.transaction(async (tx) => {
    const [own] = await tx
      .select({ replacesEntryId: t.replacesEntryId, revisionHistory: t.revisionHistory })
      .from(t)
      .where(and(eq(t.companyId, companyId), eq(t.id, entryId)));
    if (!own) throw financeError("not_found", "Kayıt bulunamadı");
    const chainIds = await replacementChainIds(tx, companyId, { id: entryId, replacesEntryId: own.replacesEntryId });
    const ids = chainIds.length > 0 ? chainIds : [entryId];
    const rows = await selectEntryViews(tx).where(and(eq(t.companyId, companyId), inArray(t.id, ids)));
    const views = new Map((await finishEntryViews(tx, companyId, rows)).map((view) => [view.id, view]));
    const entry = views.get(entryId);
    if (!entry) throw financeError("not_found", "Kayıt bulunamadı");
    const history: BusinessLedgerRevision[] = (own.revisionHistory ?? []).map((revision) => ({
      at: revision.at,
      amountCents: normalizeCents(revision.amountCents),
      usdCents: normalizeCents(revision.usdCents),
      batchKey: revision.batchKey ?? null,
    }));
    const links = await entryLinks(tx, companyId, { day: entry.day, category: entry.category as BusinessLedgerCategory, areaId: entry.area?.id ?? null }, input.settings, input.now);
    return {
      ...entry,
      history,
      replacementChain: chainIds.flatMap((id) => {
        const view = views.get(id);
        return view ? [view] : [];
      }),
      links,
    };
  }, READ_SNAPSHOT);
}
