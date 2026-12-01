/**
 * Fork (finance) AdMob and DigitalOcean (design note §2.4; doc/business-finance.md §8.10.5, §8.11.5): one record per
 * money. A connected AdMob or DigitalOcean source owns its money from its history start (`backfill_from`), so the same
 * income or invoice is never booked twice, once by the source and once by hand:
 *
 * 1. `assertEntryNotCovered` (`POST /entries`): 409 `source_covers_entry` for a manual `in_app_ads` row of an AdMob
 *    source's product, or a manual `servers` row whose recurring key (`servers:<vendor slug>`) is the DigitalOcean
 *    source's `replaces_recurring_key`, on a day the source covers. Corrections go through the existing void and
 *    replacement (a voided source key is never rewritten).
 * 2. `loadBusinessManualOverlap` (activation): the manual rows of the same money on the days the source will own (for
 *    AdMob also `in_app_ads` rows without a product); activation answers 409 `manual_overlap` with the list, and the
 *    screen voids them (the existing void, a fixed reason) and activates again.
 * 3. `loadBusinessCoveredRecurringKeys`: the DigitalOcean sources' replaced recurring keys of a month, which the callers
 *    add to the dismissed keys of `recurringReminders` and `monthCloseInvoices` (both unchanged), so the replaced invoice
 *    stops asking to be typed. Hetzner, OneProvider and every other recurring invoice keep reminding.
 *
 * A source covers from its history start: the earlier of `backfill_from` and its first row (a later re-activation with a
 * shorter range keeps the rows it holds). While it is not disconnected (`setting_up` after a new key, `connected`,
 * `error`) it covers on; a disconnected one keeps covering the days it holds rows for, up to its last data day (for
 * DigitalOcean that day's whole month: its row is dated the month's 1st), so nothing it booked is typed again, while
 * later days are the owner's to type. The pull reads nothing before `backfill_from` (`readsFromHistoryStart`), so the
 * source never books a day it does not cover. Replacement rows that stand for a source's row (a corrected source
 * figure, `ledger-provenance.ts`) are never an overlap.
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { businessDataSources, businessLedgerEntries } from "@paperclipai/db";
import {
  businessMonthFirstDay,
  businessMonthLastDay,
  businessMonthOfDay,
  businessRecurringKey,
  normalizeCents,
  type BusinessDay,
  type BusinessLedgerCategory,
  type BusinessManualOverlapDetails,
  type BusinessMonth,
} from "@paperclipai/shared";
import { financeError } from "./access.js";
import { notReplacingSourceRowSql } from "./ledger-provenance.js";
import type { BusinessDataSourceRow, FinanceDbExecutor } from "./sources.js";

/** Services whose connected source owns a money line (AdMob: in-app ad income; DigitalOcean: its servers invoice). */
const COVERING_SERVICES = ["admob", "digitalocean"] as const;
const OPEN_STATES: ReadonlySet<string> = new Set(["setting_up", "connected", "error"]);
/** Rows a 409 `manual_overlap` lists at most (the total says how many there are). */
export const BUSINESS_MANUAL_OVERLAP_LIST_MAX = 200;

interface CoveringSource {
  id: string;
  service: string;
  projectId: string | null;
  from: BusinessDay;
  /** The last covered day; null while the source is not disconnected (it covers on). */
  to: BusinessDay | null;
  replacesRecurringKey: string | null;
}

async function loadCoveringSources(executor: FinanceDbExecutor, companyId: string): Promise<CoveringSource[]> {
  const rows = await executor
    .select({
      id: businessDataSources.id,
      service: businessDataSources.service,
      projectId: businessDataSources.projectId,
      connectionStatus: businessDataSources.connectionStatus,
      backfillFrom: businessDataSources.backfillFrom,
      lastDataDay: businessDataSources.lastDataDay,
      replacesRecurringKey: businessDataSources.replacesRecurringKey,
    })
    .from(businessDataSources)
    .where(and(
      eq(businessDataSources.companyId, companyId),
      inArray(businessDataSources.service, [...COVERING_SERVICES]),
      isNotNull(businessDataSources.backfillFrom),
      isNull(businessDataSources.archivedAt),
    ));
  const live = rows.filter((row) => OPEN_STATES.has(row.connectionStatus) || row.lastDataDay !== null);
  if (live.length === 0) return [];
  // Each source's first row (a re-activation with a later range keeps owning the days it already holds).
  const t = businessLedgerEntries;
  const firstDays = new Map(
    (await executor
      .select({ sourceId: t.sourceId, firstDay: sql<string>`min(${t.day})::text` })
      .from(t)
      .where(and(eq(t.companyId, companyId), inArray(t.sourceId, live.map((row) => row.id)), eq(t.entryKind, "source"), isNull(t.voidedAt)))
      .groupBy(t.sourceId))
      .map((row) => [row.sourceId as string, row.firstDay as BusinessDay]),
  );
  return live.map((row) => {
    const backfillFrom = row.backfillFrom as BusinessDay;
    const firstDay = firstDays.get(row.id);
    const open = OPEN_STATES.has(row.connectionStatus);
    const last = row.lastDataDay as BusinessDay | null;
    return {
      id: row.id,
      service: row.service,
      projectId: row.projectId,
      from: firstDay !== undefined && firstDay < backfillFrom ? firstDay : backfillFrom,
      to: open || last === null ? null : row.service === "digitalocean" ? businessMonthLastDay(businessMonthOfDay(last)) : last,
      replacesRecurringKey: row.replacesRecurringKey,
    };
  });
}

const covers = (source: CoveringSource, day: BusinessDay) => day >= source.from && (source.to === null || day <= source.to);

/** The recurring key a manual `servers` row would carry (`servers:<vendor slug>`), whether or not it repeats; else null. */
function serversKeyOf(category: BusinessLedgerCategory, vendor: string | null | undefined): string | null {
  if (category !== "servers") return null;
  const name = vendor?.trim();
  return name ? businessRecurringKey("servers", name) : null;
}

/**
 * 409 `source_covers_entry` (`details: { sourceId, service, from }`) when a connected source owns this manual entry's
 * money on its day: AdMob for `in_app_ads` of its product, DigitalOcean for `servers` of its replaced recurring key.
 */
export async function assertEntryNotCovered(
  executor: FinanceDbExecutor,
  companyId: string,
  entry: { category: BusinessLedgerCategory; day: BusinessDay; projectId: string | null; vendor: string | null },
  options: { exceptSourceId?: string | null } = {},
): Promise<void> {
  if (entry.category !== "in_app_ads" && entry.category !== "servers") return;
  const sources = await loadCoveringSources(executor, companyId);
  const serversKey = serversKeyOf(entry.category, entry.vendor);
  // A correction of a source's own row (a void with a replacement) stands for that row, not next to it.
  const covering = sources.find((source) => source.id !== options.exceptSourceId && covers(source, entry.day) && (
    (source.service === "admob" && entry.category === "in_app_ads" && entry.projectId !== null && source.projectId === entry.projectId)
    || (source.service === "digitalocean" && serversKey !== null && source.replacesRecurringKey === serversKey)
  ));
  if (!covering) return;
  throw financeError(
    "source_covers_entry",
    covering.service === "admob"
      ? "Bu ürünün uygulama içi reklam geliri bu günden itibaren AdMob kaynağından geliyor; düzeltme için kaydı iptal edip yerine yenisini yazın"
      : "Bu sunucu faturası bu aydan itibaren DigitalOcean kaynağından geliyor; düzeltme için kaydı iptal edip yerine yenisini yazın",
    { sourceId: covering.id, service: covering.service, from: covering.from },
  );
}

/**
 * The manual rows (`manual`, `replacement` of a manual row; not voided) of the money `source` will own from `from`:
 * AdMob, `in_app_ads` of its product, and at its first activation (no data yet) also of no product (in-app income typed
 * before AdMob had a product; once the source holds data, a row without a product is another network's, which
 * `assertEntryNotCovered` lets the owner type, so a re-consent never asks to void it); DigitalOcean, `servers` whose
 * recurring key is its `replaces_recurring_key`. Null when there are none (or the source owns no such line).
 */
export async function loadBusinessManualOverlap(
  executor: FinanceDbExecutor,
  source: Pick<BusinessDataSourceRow, "id" | "companyId" | "service" | "projectId" | "replacesRecurringKey" | "lastDataDay">,
  from: BusinessDay,
): Promise<BusinessManualOverlapDetails | null> {
  const t = businessLedgerEntries;
  let category: BusinessLedgerCategory;
  if (source.service === "admob") category = "in_app_ads";
  else if (source.service === "digitalocean" && source.replacesRecurringKey) category = "servers";
  else return null;
  const rows = await executor
    .select({ id: t.id, day: t.day, category: t.category, projectId: t.projectId, vendor: t.vendor, usdCents: t.usdCents })
    .from(t)
    .where(and(
      eq(t.companyId, source.companyId),
      inArray(t.entryKind, ["manual", "replacement"]),
      eq(t.category, category),
      isNull(t.voidedAt),
      gte(t.day, from),
      notReplacingSourceRowSql(),
    ))
    .orderBy(asc(t.day), asc(t.createdAt));
  const firstActivation = source.lastDataDay === null;
  const overlapping = rows.filter((row) => (source.service === "admob"
    ? row.projectId === source.projectId || (row.projectId === null && firstActivation)
    : serversKeyOf(row.category as BusinessLedgerCategory, row.vendor) === source.replacesRecurringKey));
  if (overlapping.length === 0) return null;
  return {
    sourceId: source.id,
    from,
    total: overlapping.length,
    entries: overlapping.slice(0, BUSINESS_MANUAL_OVERLAP_LIST_MAX).map((row) => ({
      entryId: row.id,
      day: row.day,
      category: row.category as BusinessLedgerCategory,
      projectId: row.projectId,
      vendor: row.vendor,
      usdCents: normalizeCents(row.usdCents),
    })),
  };
}

/**
 * The recurring keys connected DigitalOcean sources own in `month` (their history started on or before its 1st): the
 * callers add them to the dismissed keys of the reminders and the month close's invoice check.
 */
export async function loadBusinessCoveredRecurringKeys(executor: FinanceDbExecutor, companyId: string, month: BusinessMonth): Promise<string[]> {
  const firstDay = businessMonthFirstDay(month);
  const sources = await loadCoveringSources(executor, companyId);
  return [...new Set(sources
    .filter((source) => source.service === "digitalocean" && source.replacesRecurringKey !== null && covers(source, firstDay))
    .map((source) => source.replacesRecurringKey as string))];
}
