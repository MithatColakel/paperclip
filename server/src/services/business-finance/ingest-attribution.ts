/**
 * Fork (finance) AppsFlyer (doc/business-finance.md §8.9, §6.6): the batch writer's attribution part. `ingestBusinessBatch`
 * calls it for a source whose service provides attribution rows (AppsFlyer), inside its transaction, after its source lock
 * and checks, so the rows share the batch's lock, window, bookkeeping and activity row.
 *
 * Same rules as the source's other rows: the batch is authoritative for its window, so a row of the source in the window
 * that the batch no longer carries goes to zero (never deleted), a changed row is updated in place with `revision + 1`,
 * and an unchanged one is left alone. These rows are never money: nothing here touches the ledger, a rate or a month
 * lock, and the read (`attribution.ts`) shows them apart from the P&L.
 */
import { and, eq, gte, lte } from "drizzle-orm";
import { businessAttributionDays, type Db } from "@paperclipai/db";
import { compareCents, normalizeCents, type BusinessDay } from "@paperclipai/shared";
import type { PlannedAttributionRow } from "./ingest-plan.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Insert = typeof businessAttributionDays.$inferInsert;

const INSERT_CHUNK = 500;
const ZERO = normalizeCents("0");

export interface BusinessAttributionWriteCounts {
  inserted: number;
  updated: number;
  unchanged: number;
  zeroed: number;
}

function sameCost(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b;
  return compareCents(a, b) === 0;
}

/** Write one batch's attribution rows (§6.6.4 window rules); the caller holds the source lock and owns the transaction. */
export async function writeBusinessAttributionRows(
  tx: Db | DbTransaction,
  input: {
    companyId: string;
    source: { id: string; projectId: string | null };
    rows: readonly PlannedAttributionRow[];
    window: { from: BusinessDay; to: BusinessDay };
    currency: string;
    batchKey: string;
    now: Date;
  },
): Promise<BusinessAttributionWriteCounts> {
  const { companyId, source, window, currency, batchKey, now } = input;
  const t = businessAttributionDays;
  const counts: BusinessAttributionWriteCounts = { inserted: 0, updated: 0, unchanged: 0, zeroed: 0 };
  const existing = await tx
    .select({
      id: t.id,
      dedupeKey: t.dedupeKey,
      channel: t.channel,
      installs: t.installs,
      clicks: t.clicks,
      impressions: t.impressions,
      costCents: t.costCents,
      currency: t.currency,
      revision: t.revision,
    })
    .from(t)
    .where(and(eq(t.companyId, companyId), eq(t.sourceId, source.id), gte(t.day, window.from), lte(t.day, window.to)));
  const byKey = new Map(existing.map((row) => [row.dedupeKey, row]));
  const incoming = new Set<string>();
  const inserts: Insert[] = [];
  for (const row of input.rows) {
    incoming.add(row.key);
    const held = byKey.get(row.key);
    if (!held) {
      inserts.push({
        companyId,
        sourceId: source.id,
        projectId: source.projectId,
        day: row.day,
        mediaSource: row.mediaSource,
        agency: row.agency,
        campaign: row.campaign,
        channel: row.channel,
        installs: row.installs,
        clicks: row.clicks,
        impressions: row.impressions,
        costCents: row.costCents,
        currency,
        dedupeKey: row.key,
        batchKey,
        createdAt: now,
        updatedAt: now,
      });
      counts.inserted++;
      continue;
    }
    const same = held.installs === row.installs && held.clicks === row.clicks && held.impressions === row.impressions
      && sameCost(held.costCents, row.costCents) && held.currency === currency && held.channel === row.channel;
    if (same) {
      counts.unchanged++;
      continue;
    }
    await tx
      .update(t)
      .set({
        channel: row.channel,
        installs: row.installs,
        clicks: row.clicks,
        impressions: row.impressions,
        costCents: row.costCents,
        currency,
        revision: held.revision + 1,
        batchKey,
        updatedAt: now,
      })
      .where(and(eq(t.id, held.id), eq(t.companyId, companyId)));
    counts.updated++;
  }
  // A row the window no longer carries reads zero: the provider dropped it (a correction to nothing), never deleted.
  const prefix = `src:${source.id}:a:`;
  for (const held of existing) {
    if (incoming.has(held.dedupeKey) || !held.dedupeKey.startsWith(prefix)) continue;
    const zero = held.installs === 0 && held.clicks === 0 && held.impressions === 0 && (held.costCents === null || compareCents(held.costCents, 0) === 0);
    if (zero) continue;
    await tx
      .update(t)
      .set({
        installs: 0,
        clicks: 0,
        impressions: 0,
        costCents: held.costCents === null ? null : ZERO,
        revision: held.revision + 1,
        batchKey,
        updatedAt: now,
      })
      .where(and(eq(t.id, held.id), eq(t.companyId, companyId)));
    counts.zeroed++;
  }
  for (let index = 0; index < inserts.length; index += INSERT_CHUNK) {
    await tx.insert(t).values(inserts.slice(index, index + INSERT_CHUNK));
  }
  return counts;
}

