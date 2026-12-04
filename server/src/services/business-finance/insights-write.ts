/**
 * Fork (finance) plan 2026-12-04, Faz 1: the insight writer (doc/business-finance.md §8.8.8). The pull is its only caller:
 * it writes each of a claim's insight reads for one source in its own savepoint of the claim's transaction, after the
 * returns batches (`writeBusinessInsightRead`), then logs one activity row for the reads written
 * (`recordBusinessInsightsPulled`).
 *
 * What a read replaces:
 * - curves: its cohorts' ages are upserted (the latest read wins; an age never read again keeps its last value);
 * - forecasts and retention: upserted per week of reading (`measured_week`, the Monday of the as-of day), so each week
 *   keeps one row and later weeks add their own;
 * - events: the read's event and dimension on the read's days are replaced (a series gone from the answer is gone);
 * - the keyword funnel: the read's install week is replaced.
 * A row that does not belong to its read (another segment, event or week, a day outside the range) refuses that read
 * (`BusinessInsightRowError`): the pull records it as an insight failure, never as the source's. The activity row carries
 * counts only (H11). Every write names the source's company (H5).
 */
import { and, eq, gte, lte, sql } from "drizzle-orm";
import {
  businessCohortCurves,
  businessCohortPredictions,
  businessKeywordFunnelWeeks,
  businessRetentionSnapshots,
  businessSubscriptionEventDays,
  type businessDataSources,
  type Db,
} from "@paperclipai/db";
import {
  businessInsightReadKey,
  businessWeekStart,
  type BusinessDay,
  type BusinessInsightRead,
  type BusinessInsightRows,
  type BusinessInsightSegment,
} from "@paperclipai/shared";
import { logActivity, type ActivityPublication } from "../activity-log.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type SourceRow = typeof businessDataSources.$inferSelect;

/** One insight read and the rows it returned. */
export interface BusinessInsightReadResult {
  read: BusinessInsightRead;
  rows: BusinessInsightRows;
}

export interface BusinessInsightWriteCounts {
  curves: number;
  predictions: number;
  retention: number;
  events: number;
  keywordFunnel: number;
}

/** A row that does not belong to the read it came with (a provider parser bug): the call writes nothing. */
export class BusinessInsightRowError extends Error {
  constructor(readonly readKey: string) {
    super("Insight row does not match its read");
    this.name = "BusinessInsightRowError";
  }
}

const CHUNK = 500;

function chunks<T>(items: readonly T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size));
  return out;
}

const sameSegment = (a: BusinessInsightSegment, b: BusinessInsightSegment) => a.kind === b.kind && a.value === b.value;

/** Refuses a row that the read could not have produced. */
function assertRowsBelong(result: BusinessInsightReadResult): void {
  const { read, rows } = result;
  const refuse = () => {
    throw new BusinessInsightRowError(businessInsightReadKey(read));
  };
  const others = (kinds: Array<keyof BusinessInsightRows>) => kinds.some((kind) => rows[kind].length > 0);
  switch (read.read) {
    case "curves":
      if (others(["retention", "events", "keywordFunnel"])) refuse();
      for (const row of [...rows.curves, ...rows.predictions]) {
        if (!sameSegment(row.segment, read.segment) || row.unit !== read.unit || row.cohortStart < read.from || row.cohortStart > read.to) refuse();
      }
      return;
    case "retention":
      if (others(["curves", "predictions", "events", "keywordFunnel"])) refuse();
      for (const row of rows.retention) {
        if (!sameSegment(row.segment, read.segment) || row.withTrial !== read.withTrial || row.cohortMonth !== read.from) refuse();
      }
      return;
    case "events":
      if (others(["curves", "predictions", "retention", "keywordFunnel"])) refuse();
      for (const row of rows.events) {
        if (row.event !== read.event || row.dimension !== read.dimension || row.day < read.from || row.day > read.to) refuse();
      }
      return;
    case "keywordFunnel":
      if (others(["curves", "predictions", "retention", "events"])) refuse();
      for (const row of rows.keywordFunnel) if (row.weekStart !== read.weekStart) refuse();
      return;
  }
}

export function emptyBusinessInsightWriteCounts(): BusinessInsightWriteCounts {
  return { curves: 0, predictions: 0, retention: 0, events: 0, keywordFunnel: 0 };
}

/** Write one insight read for one source (see the file comment); returns the rows written per kind. */
export async function writeBusinessInsightRead(
  tx: Db | DbTransaction,
  input: {
    source: Pick<SourceRow, "id" | "companyId" | "projectId">;
    result: BusinessInsightReadResult;
    asOfDay: BusinessDay;
    now: Date;
  },
): Promise<BusinessInsightWriteCounts> {
  const { source, now } = input;
  const owner = { companyId: source.companyId, sourceId: source.id, projectId: source.projectId };
  const measuredWeek = businessWeekStart(input.asOfDay);
  const counts = emptyBusinessInsightWriteCounts();
  assertRowsBelong(input.result);
  const { read, rows } = input.result;
  for (const part of chunks(rows.curves)) {
    await tx
      .insert(businessCohortCurves)
      .values(part.map((row) => ({
        ...owner,
        segmentKind: row.segment.kind,
        segmentValue: row.segment.value,
        cohortUnit: row.unit,
        cohortStart: row.cohortStart,
        ageDays: row.ageDays,
        grossCents: row.grossCents,
        proceedsCents: row.proceedsCents,
        netCents: row.netCents,
        paidSubscribers: row.paidSubscribers,
        installs: row.installs,
        measuredAt: now,
      })))
      .onConflictDoUpdate({
        target: [
          businessCohortCurves.companyId, businessCohortCurves.sourceId, businessCohortCurves.segmentKind, businessCohortCurves.segmentValue,
          businessCohortCurves.cohortUnit, businessCohortCurves.cohortStart, businessCohortCurves.ageDays,
        ],
        set: {
          projectId: sql`excluded.project_id`,
          grossCents: sql`excluded.gross_cents`,
          proceedsCents: sql`excluded.proceeds_cents`,
          netCents: sql`excluded.net_cents`,
          paidSubscribers: sql`excluded.paid_subscribers`,
          installs: sql`excluded.installs`,
          measuredAt: sql`excluded.measured_at`,
          updatedAt: now,
        },
      });
    counts.curves += part.length;
  }

  for (const part of chunks(rows.predictions)) {
    await tx
      .insert(businessCohortPredictions)
      .values(part.map((row) => ({
        ...owner,
        segmentKind: row.segment.kind,
        segmentValue: row.segment.value,
        cohortUnit: row.unit,
        cohortStart: row.cohortStart,
        horizonMonths: row.horizonMonths,
        measuredWeek,
        grossCents: row.grossCents,
        proceedsCents: row.proceedsCents,
        netCents: row.netCents,
        ltvNetCents: row.ltvNetCents,
        paidSubscribers: row.paidSubscribers,
        installs: row.installs,
        realizedNetCents: row.realizedNetCents,
        measuredAt: now,
      })))
      .onConflictDoUpdate({
        target: [
          businessCohortPredictions.companyId, businessCohortPredictions.sourceId, businessCohortPredictions.segmentKind,
          businessCohortPredictions.segmentValue, businessCohortPredictions.cohortUnit, businessCohortPredictions.cohortStart,
          businessCohortPredictions.horizonMonths, businessCohortPredictions.measuredWeek,
        ],
        set: {
          projectId: sql`excluded.project_id`,
          grossCents: sql`excluded.gross_cents`,
          proceedsCents: sql`excluded.proceeds_cents`,
          netCents: sql`excluded.net_cents`,
          ltvNetCents: sql`excluded.ltv_net_cents`,
          paidSubscribers: sql`excluded.paid_subscribers`,
          installs: sql`excluded.installs`,
          realizedNetCents: sql`excluded.realized_net_cents`,
          measuredAt: sql`excluded.measured_at`,
          updatedAt: now,
        },
      });
    counts.predictions += part.length;
  }

  for (const part of chunks(rows.retention)) {
    await tx
      .insert(businessRetentionSnapshots)
      .values(part.map((row) => ({
        ...owner,
        segmentKind: row.segment.kind,
        segmentValue: row.segment.value,
        cohortMonth: row.cohortMonth,
        withTrial: row.withTrial,
        step: row.step,
        subscribers: row.subscribers,
        measuredWeek,
        measuredAt: now,
      })))
      .onConflictDoUpdate({
        target: [
          businessRetentionSnapshots.companyId, businessRetentionSnapshots.sourceId, businessRetentionSnapshots.segmentKind,
          businessRetentionSnapshots.segmentValue, businessRetentionSnapshots.cohortMonth, businessRetentionSnapshots.withTrial,
          businessRetentionSnapshots.step, businessRetentionSnapshots.measuredWeek,
        ],
        set: { projectId: sql`excluded.project_id`, subscribers: sql`excluded.subscribers`, measuredAt: sql`excluded.measured_at`, updatedAt: now },
      });
    counts.retention += part.length;
  }

  if (read.read === "events") {
    await tx
      .delete(businessSubscriptionEventDays)
      .where(and(
        eq(businessSubscriptionEventDays.companyId, source.companyId),
        eq(businessSubscriptionEventDays.sourceId, source.id),
        eq(businessSubscriptionEventDays.event, read.event),
        eq(businessSubscriptionEventDays.dimension, read.dimension),
        gte(businessSubscriptionEventDays.day, read.from),
        lte(businessSubscriptionEventDays.day, read.to),
      ));
    for (const part of chunks(rows.events)) {
      await tx.insert(businessSubscriptionEventDays).values(part.map((row) => ({
        ...owner,
        day: row.day,
        event: row.event,
        dimension: row.dimension,
        value: row.value,
        count: row.count,
        measuredAt: now,
      })));
      counts.events += part.length;
    }
  }

  if (read.read === "keywordFunnel") {
    await tx
      .delete(businessKeywordFunnelWeeks)
      .where(and(
        eq(businessKeywordFunnelWeeks.companyId, source.companyId),
        eq(businessKeywordFunnelWeeks.sourceId, source.id),
        eq(businessKeywordFunnelWeeks.weekStart, read.weekStart),
      ));
    for (const part of chunks(rows.keywordFunnel)) {
      await tx.insert(businessKeywordFunnelWeeks).values(part.map((row) => ({
        ...owner,
        weekStart: row.weekStart,
        keyword: row.keyword,
        installs: row.installs,
        trials: row.trials,
        paid: row.paid,
        trialBillingExits: row.trialBillingExits,
        trialGraceExits: row.trialGraceExits,
        measuredAt: now,
      })));
      counts.keywordFunnel += part.length;
    }
  }

  return counts;
}

/** The claim's one activity row for the insight reads it wrote: the as-of day, the reads and the rows per kind (H11). */
export async function recordBusinessInsightsPulled(
  tx: Db | DbTransaction,
  publications: ActivityPublication[],
  input: { source: Pick<SourceRow, "id" | "companyId">; asOfDay: BusinessDay; reads: number; counts: BusinessInsightWriteCounts },
): Promise<void> {
  await logActivity(tx as unknown as Db, {
    companyId: input.source.companyId,
    actorType: "system",
    actorId: "business-finance-pull",
    action: "business_finance.insights_pulled",
    entityType: "business_data_source",
    entityId: input.source.id,
    details: { sourceId: input.source.id, asOfDay: input.asOfDay, reads: input.reads, counts: { ...input.counts } },
  }, publications);
}
