/**
 * Fork (finance, phase-3 integration, decision 2, 2026-11-29): the state of an Adapty source's long-term cohort reads
 * (doc/business-finance.md §6.5 "Beyond 60 days", §8.8.2's phase-3 row). Their request bodies (`renewal_days` beyond 60,
 * the cohort call without `attribution_campaign`) are not yet verified against the account, so the pull keeps them apart
 * from the daily P&L feed: a long-term read that fails (a provider error, an answer of an unknown shape, or a batch the
 * writer refused) never changes the source's status, failure count or next pull (`pull-service.ts`); it is recorded
 * here, for the long-term view only.
 *
 * - `recordBusinessLongTermReadFailure`: one activity row `business_finance.long_term_read_failed { sourceId, code,
 *   failedAt }` (system `business-finance-pull`; a source error code and the application clock's time, no amount or
 *   name, H11) when the source moves into the failed state or its code changes; a failure repeated with the same code
 *   and no successful read since writes nothing more.
 * - `loadBusinessLongTermReads`: `GET /returns/long-term`'s `reads`: per Adapty source of the company that was ever
 *   connected (one per product), `failed` ("okunamadı") when its latest failure is not older than its latest successful
 *   long-term read, else `ok` once a long-term read succeeded, else `unverified` ("doğrulanmadı"). A successful read is
 *   known by its rows: only the long-term reads write cohort ages beyond 60 days, and the batch writer stamps
 *   `measured_at` on every row a read carries, changed or not (review 2, decision D).
 * Every query filters by company (H5).
 */
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { activityLog, businessCohortReturns, businessDataSources, type Db } from "@paperclipai/db";
import {
  BUSINESS_LONG_TERM_AGES,
  BUSINESS_SOURCE_ERROR_CODES,
  type BusinessLongTermView,
  type BusinessSourceErrorCode,
} from "@paperclipai/shared";
import { logActivity, type ActivityPublication } from "../activity-log.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Executor = Db | DbTransaction;

/** The activity action of a failed long-term read (see the file comment). */
export const BUSINESS_LONG_TERM_READ_FAILED_ACTION = "business_finance.long_term_read_failed";

interface LongTermReadFacts {
  failure: { code: BusinessSourceErrorCode; failedAt: number } | null;
  /** The latest successful long-term read (epoch ms), null when none. */
  readAt: number | null;
}

function sourceErrorCode(value: unknown): BusinessSourceErrorCode | null {
  return typeof value === "string" && (BUSINESS_SOURCE_ERROR_CODES as readonly string[]).includes(value) ? (value as BusinessSourceErrorCode) : null;
}

async function loadLongTermReadFacts(executor: Executor, companyId: string, sourceId: string): Promise<LongTermReadFacts> {
  const [failure] = await executor
    .select({ details: activityLog.details, createdAt: activityLog.createdAt })
    .from(activityLog)
    .where(and(
      eq(activityLog.companyId, companyId),
      eq(activityLog.entityType, "business_data_source"),
      eq(activityLog.entityId, sourceId),
      eq(activityLog.action, BUSINESS_LONG_TERM_READ_FAILED_ACTION),
    ))
    .orderBy(desc(activityLog.createdAt))
    .limit(1);
  const [read] = await executor
    .select({ at: sql<string | null>`(floor(extract(epoch from max(${businessCohortReturns.measuredAt})) * 1000))::bigint::text` })
    .from(businessCohortReturns)
    .where(and(
      eq(businessCohortReturns.companyId, companyId),
      eq(businessCohortReturns.sourceId, sourceId),
      inArray(businessCohortReturns.ageDays, [...BUSINESS_LONG_TERM_AGES]),
    ));
  const readAt = read?.at == null ? Number.NaN : Number(read.at);
  let facts: LongTermReadFacts["failure"] = null;
  if (failure) {
    // The application clock's time the pull wrote (the row's own time is the database's), else the row's time.
    const stamped = typeof failure.details?.failedAt === "string" ? Date.parse(failure.details.failedAt) : Number.NaN;
    facts = {
      code: sourceErrorCode(failure.details?.code) ?? "response_shape",
      failedAt: Number.isFinite(stamped) ? stamped : failure.createdAt.getTime(),
    };
  }
  return { failure: facts, readAt: Number.isFinite(readAt) ? readAt : null };
}

function isFailing(facts: LongTermReadFacts): boolean {
  return facts.failure !== null && (facts.readAt === null || facts.failure.failedAt >= facts.readAt);
}

/**
 * Records a failed long-term read of a source inside the pull's outcome transaction (see the file comment). Returns
 * whether it wrote an activity row.
 */
export async function recordBusinessLongTermReadFailure(
  tx: Executor,
  publications: ActivityPublication[],
  input: { companyId: string; sourceId: string; code: BusinessSourceErrorCode; now: Date },
): Promise<boolean> {
  const facts = await loadLongTermReadFacts(tx, input.companyId, input.sourceId);
  if (isFailing(facts) && facts.failure?.code === input.code) return false;
  await logActivity(tx as unknown as Db, {
    companyId: input.companyId,
    actorType: "system",
    actorId: "business-finance-pull",
    action: BUSINESS_LONG_TERM_READ_FAILED_ACTION,
    entityType: "business_data_source",
    entityId: input.sourceId,
    details: { sourceId: input.sourceId, code: input.code, failedAt: input.now.toISOString() },
  }, publications);
  return true;
}

/** `GET /returns/long-term`'s `reads` (see the file comment), optionally of one product. */
export async function loadBusinessLongTermReads(
  executor: Executor,
  companyId: string,
  filters: { projectId?: string } = {},
): Promise<BusinessLongTermView["reads"]> {
  const sources = await executor
    .select({ id: businessDataSources.id, projectId: businessDataSources.projectId })
    .from(businessDataSources)
    .where(and(
      eq(businessDataSources.companyId, companyId),
      eq(businessDataSources.service, "adapty"),
      isNull(businessDataSources.archivedAt),
      isNotNull(businessDataSources.connectedAt),
      filters.projectId === undefined ? undefined : eq(businessDataSources.projectId, filters.projectId),
    ))
    .orderBy(businessDataSources.id);
  const reads: BusinessLongTermView["reads"] = [];
  for (const source of sources) {
    const facts = await loadLongTermReadFacts(executor, companyId, source.id);
    const failing = isFailing(facts);
    reads.push({
      sourceId: source.id,
      projectId: source.projectId,
      state: failing ? "failed" : facts.readAt !== null ? "ok" : "unverified",
      code: failing ? facts.failure!.code : null,
      failedAt: facts.failure ? new Date(facts.failure.failedAt).toISOString() : null,
      readAt: facts.readAt === null ? null : new Date(facts.readAt).toISOString(),
    });
  }
  return reads;
}
