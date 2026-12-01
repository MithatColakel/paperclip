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
 * A source covers while it is not archived, has a history start and is not disconnected (`setting_up` after a new key,
 * `connected` or `error`); a disconnected source owns nothing new. Replacement rows that stand for a source's row (a
 * corrected source figure, `ledger-provenance.ts`) are never an overlap.
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import { businessDataSources, businessLedgerEntries } from "@paperclipai/db";
import {
  businessMonthFirstDay,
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
const COVERING_STATES = ["setting_up", "connected", "error"] as const;
/** Rows a 409 `manual_overlap` lists at most (the total says how many there are). */
export const BUSINESS_MANUAL_OVERLAP_LIST_MAX = 200;

interface CoveringSource {
  id: string;
  service: string;
  projectId: string | null;
  from: BusinessDay;
  replacesRecurringKey: string | null;
}

async function loadCoveringSources(executor: FinanceDbExecutor, companyId: string): Promise<CoveringSource[]> {
  const rows = await executor
    .select({
      id: businessDataSources.id,
      service: businessDataSources.service,
      projectId: businessDataSources.projectId,
      backfillFrom: businessDataSources.backfillFrom,
      replacesRecurringKey: businessDataSources.replacesRecurringKey,
    })
    .from(businessDataSources)
    .where(and(
      eq(businessDataSources.companyId, companyId),
      inArray(businessDataSources.service, [...COVERING_SERVICES]),
      inArray(businessDataSources.connectionStatus, [...COVERING_STATES]),
      isNotNull(businessDataSources.backfillFrom),
      isNull(businessDataSources.archivedAt),
    ));
  return rows.map((row) => ({
    id: row.id,
    service: row.service,
    projectId: row.projectId,
    from: row.backfillFrom as BusinessDay,
    replacesRecurringKey: row.replacesRecurringKey,
  }));
}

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
): Promise<void> {
  if (entry.category !== "in_app_ads" && entry.category !== "servers") return;
  const sources = await loadCoveringSources(executor, companyId);
  const serversKey = serversKeyOf(entry.category, entry.vendor);
  const covering = sources.find((source) => entry.day >= source.from && (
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
 * AdMob, `in_app_ads` of its product or of no product; DigitalOcean, `servers` whose recurring key is its
 * `replaces_recurring_key`. Null when there are none (or the source owns no such line).
 */
export async function loadBusinessManualOverlap(
  executor: FinanceDbExecutor,
  source: Pick<BusinessDataSourceRow, "id" | "companyId" | "service" | "projectId" | "replacesRecurringKey">,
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
  const overlapping = rows.filter((row) => (source.service === "admob"
    ? row.projectId === null || row.projectId === source.projectId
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
    .filter((source) => source.service === "digitalocean" && source.replacesRecurringKey !== null && source.from <= firstDay)
    .map((source) => source.replacesRecurringKey as string))];
}
