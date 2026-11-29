/**
 * Fork (finance): where a ledger row's figure comes from, for the views that split rows by origin (decision 8 of the
 * phase-1b integration, 2026-11-29; doc/business-finance.md §2.3.5, §6.2.4, §6.3.2).
 *
 * A replacement row (`entry_kind = 'replacement'`) carries no `source_id`: a person typed it, but it stands for the row it
 * replaced and, through it, for the first row of its replacement chain. When that first row was written by a source (an
 * Adapty pull or an Apple Ads device: `source_id` set, `entry_kind = 'source'`), the replacement is a corrected source
 * figure, not a manual entry. So:
 *   - Kaynaklar's manual cards (`source-views.ts`: the month totals of "Elle girilen giderler/gelirler" and the recurring
 *     invoice reminders) leave such replacements out;
 *   - Kayıtlar's source filter (`ledger.ts`) lists such a replacement under the source of its chain and leaves it out of
 *     the manual sources, so the filter and the cards always read the same rows.
 *
 * The chain is walked with a recursive query inside the row's company, bounded by UNION (a cycle in old data cannot
 * loop). The helpers return SQL for the `business_ledger_entries` table of the outer query, which must not be aliased.
 */
import { sql, type SQL } from "drizzle-orm";
import { businessLedgerEntries } from "@paperclipai/db";

/**
 * SQL: the outer `business_ledger_entries` row is a replacement whose chain reaches a row a source wrote; with
 * `sourceId`, a row that source wrote.
 */
export function replacesSourceRowSql(sourceId?: string): SQL<boolean> {
  const t = businessLedgerEntries;
  const reached = sourceId === undefined
    ? sql`chain.source_id is not null or chain.entry_kind = 'source'`
    : sql`chain.source_id = ${sourceId}`;
  return sql<boolean>`(${t.entryKind} = 'replacement' and exists (
    with recursive chain as (
      select p.id, p.company_id, p.replaces_entry_id, p.source_id, p.entry_kind
      from ${t} p
      where p.id = ${t.replacesEntryId} and p.company_id = ${t.companyId}
      union
      select p.id, p.company_id, p.replaces_entry_id, p.source_id, p.entry_kind
      from ${t} p
      join chain on p.id = chain.replaces_entry_id and p.company_id = chain.company_id
    )
    select 1 from chain where ${reached}
  ))`;
}

/** SQL: the outer row is not a replacement of a source's row (a manual entry, or a replacement of one). */
export function notReplacingSourceRowSql(): SQL<boolean> {
  return sql<boolean>`not ${replacesSourceRowSql()}`;
}
