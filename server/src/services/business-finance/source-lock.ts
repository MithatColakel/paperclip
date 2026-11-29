/**
 * Fork (finance): the per-source write lock of the batch writer (doc/business-finance.md §6.6.6), in a file of its own so
 * the batch writer (`ingest.ts`) and the campaign links (`campaign-links.ts`, which the writer imports) share it without
 * an import cycle. `ingest.ts` re-exports it under the same name for every other caller.
 */
import { sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * `pg_advisory_xact_lock(hashtextextended('paperclip:business-finance:source:<id>', 0))`. Callers that also lock the
 * source row take this first, so every writer of a source uses one lock order.
 */
export async function lockBusinessSourceForIngest(tx: Db | DbTransaction, sourceId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`paperclip:business-finance:source:${sourceId}`}, 0))`);
}
