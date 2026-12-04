/**
 * Fork (finance): the daily server pull (doc/business-finance.md §8.2–§8.5).
 *
 * Durable truth is `business_data_sources` (`next_pull_at`, the lease, `failure_count`, `pull_local_time`,
 * the backfill cursor) and `business_finance_settings.time_zone`. One pass claims due sources one at a time
 * (the application clock is passed into SQL, never `now()`), resolves each source's key once, runs the
 * provider for the claim's windows within a request budget, and writes the outcome in one transaction
 * fenced by the lease token. `nextDeadline` gives the coordinator the earliest stored deadline; with no
 * eligible source it is null: no timer and no further SQL (rules/sleep-aware-background-work.mdc).
 *
 * The eligibility predicate exists once (`businessPullEligible`) with a SQL twin for the idle-sleep blocker
 * (`BUSINESS_PULL_PENDING_SQL`); a test checks both select the same rows.
 *
 * Fork (finance) phase 2: after its windows a claim makes the day's returns reads of the provider (Adapty: one cohort
 * request per campaign, one funnel request per install day; `pull-returns.ts`) with what is left of the same request
 * budget, and the reads that do not fit continue on the next passes. They need no deadline of their own: they ride on
 * the source's stored deadline, so a source that is not connected (no `next_pull_at`) is never read. Review 2, decision
 * D: the owner's "Şu günden yeniden çek" reaches them too: after the re-read ledger windows, the claims read the returns
 * data of the asked days again (`pull-returns.ts`), so a provider's recalculation reaches Getiri and the campaign money.
 * Phase-3 integration, decision 2: the long-term reads (`pull-long-term.ts`) use request bodies not yet verified against
 * the account, so their failure (a provider error, an answer of an unknown shape, a batch the writer refused) never
 * changes the source's status, failure count or deadline: it is recorded for the long-term view only
 * (`long-term-reads.ts`), and the source makes no other long-term read that day (this process remembers it).
 */
import { randomUUID } from "node:crypto";
import { and, asc, eq, isNotNull, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import { businessDataSources, businessFinanceSettings, companies, type Db } from "@paperclipai/db";
import {
  BUSINESS_FINANCE_DEFAULT_TIME_ZONE,
  BUSINESS_FINANCE_FEATURES,
  BUSINESS_INGEST_LIMITS,
  addDays,
  asOfDay,
  businessInsightReadKey,
  localDay,
  type BusinessDay,
  type BusinessSourceService,
} from "@paperclipai/shared";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { logger } from "../../middleware/logger.js";
import { businessIngestErrorCode, ingestBusinessBatch, lockBusinessSourceForIngest } from "./ingest.js";
import { adaptyPullProvider } from "./providers/adapty.js";
import { adaptyReturnsReader } from "./providers/adapty-returns.js";
import { appsflyerPullProvider } from "./providers/appsflyer.js";
import { admobPullProvider } from "./providers/admob.js";
import { digitaloceanPullProvider } from "./providers/digitalocean.js";
import {
  BusinessPullError,
  businessPullFailure,
  businessPullFailureShowsError,
  businessPullRetryAt,
  businessReturnsItemKey,
  clipPullWindowsToHistory,
  monthAlignPullWindows,
  nextDailyPullAt,
  nextResendFrom,
  pullOutageGap,
  pullResendFrom,
  pullWindows,
  widenPullWindows,
  type BusinessPulledBatch,
  type BusinessPullFetcher,
  type BusinessPullProvider,
  type BusinessPullWindow,
  type BusinessReturnsItem,
  type PullFailure,
} from "./pull-schedule.js";
import {
  businessReturnsBatches,
  createBusinessReturnsProgress,
  loadBusinessReturnsItems,
  type BusinessReturnsBatch,
  type BusinessReturnsRead,
} from "./pull-returns.js";
import { BUSINESS_LONG_TERM_COHORT_AGES, isBusinessLongTermItem } from "./pull-long-term.js";
import { recordBusinessLongTermReadFailure } from "./long-term-reads.js";
import {
  BusinessInsightRowError,
  emptyBusinessInsightWriteCounts,
  recordBusinessInsightsPulled,
  writeBusinessInsightRead,
  type BusinessInsightReadResult,
} from "./insights-write.js";
import { safeErrorCodes } from "../../db-errors.js";
import { recordBusinessForecastSnapshots } from "./forecast-snapshots.js";
import { resolveBusinessSourceKey, type BusinessSourceKeyResult } from "./source-credentials.js";

type DbTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
type SourceRow = typeof businessDataSources.$inferSelect;

/**
 * The pending-work predicate (§8.2): a server-pull source with a stored deadline, not archived, in a company
 * that is not archived (paused companies keep pulling: revenue flows while agents are paused) and with
 * Finance switched on. Queries using it join `companies` and `business_finance_settings`.
 */
export const businessPullEligible = () => and(
  eq(businessDataSources.mode, "server_pull"),
  isNotNull(businessDataSources.nextPullAt),
  isNull(businessDataSources.archivedAt),
  ne(companies.status, "archived"),
  isNotNull(businessFinanceSettings.enabledAt),
);

/** The SQL twin of `businessPullEligible` for the idle-sleep blocker (`idle-sleep-safety.ts` WORK_CHECKS). */
export const BUSINESS_PULL_PENDING_SQL = `SELECT 1 FROM business_data_sources s
  JOIN companies c ON c.id = s.company_id JOIN business_finance_settings f ON f.company_id = s.company_id
  WHERE s.mode = 'server_pull' AND s.next_pull_at IS NOT NULL AND s.archived_at IS NULL
    AND c.status <> 'archived' AND f.enabled_at IS NOT NULL`;

export const BUSINESS_PULL_LEASE_MS = 10 * 60_000;
export const BUSINESS_PULL_SOURCES_PER_PASS = 20;
export const BUSINESS_PULL_PASS_BUDGET_MS = 5 * 60_000;
/**
 * Requests per claim (§8.3). An Adapty phase-1a window costs 10 requests (`ADAPTY_REQUESTS_PER_WINDOW`), whatever its
 * length (always 31-day chunks; there is no per-day fallback), so a claim covers six windows.
 */
export const BUSINESS_PULL_REQUEST_BUDGET = 60;
/** A claim's provider calls stop before its lease can expire (§8.3: the final write checks the lease anyway). */
export const BUSINESS_PULL_CLAIM_TIMEOUT_MS = 8 * 60_000;
/**
 * Fork (finance) phase 2: a claim starts no returns read after this long (well before the claim timeout), so a slow
 * provider leaves the rest of the day's reads to the next pass instead of failing the claim.
 */
export const BUSINESS_PULL_RETURNS_TIME_BUDGET_MS = 4 * 60_000;

/**
 * Server-pull providers. Phase 1a has Adapty only; H1: the server never calls Apple, so no Apple module exists.
 * Fork (finance) phase 2: the Adapty provider also reads returns (cohorts per campaign, the funnel per install day).
 * Fork (finance) phase 3: and the cohorts beyond 60 days while `BUSINESS_FINANCE_FEATURES.longTerm` is on (`pull-long-term.ts`).
 * Fork (finance) AppsFlyer (doc §8.9): attribution counts per app, UTC days, 6 report calls a claim, windows of 3+ days.
 * Fork (finance) plan 2026-12-04 Faz 1: and the insight reads while `BUSINESS_FINANCE_FEATURES.insights` is on
 * (`pull-insights.ts`, `insights-write.ts`).
 */
const DEFAULT_PROVIDERS: Partial<Record<BusinessSourceService, BusinessPullProvider>> = {
  adapty: {
    ...adaptyPullProvider,
    returns: adaptyReturnsReader({ longTerm: BUSINESS_FINANCE_FEATURES.longTerm, insights: BUSINESS_FINANCE_FEATURES.insights }),
  },
  appsflyer: appsflyerPullProvider,
  // Fork (finance) AdMob and DigitalOcean (doc §8.10, §8.11): in-app ad income per Los Angeles day; server cost of the
  // chosen DigitalOcean projects per UTC month (whole-month windows, the previous month re-read every day).
  admob: admobPullProvider,
  digitalocean: digitaloceanPullProvider,
};

export interface BusinessFinancePullServiceOptions {
  /** The application clock (tests pass their own); every instant written or compared in SQL comes from it. */
  now?: () => Date;
  fetcher?: BusinessPullFetcher;
  resolveKey?: (db: Db, source: SourceRow) => Promise<BusinessSourceKeyResult>;
  providers?: Partial<Record<BusinessSourceService, BusinessPullProvider>>;
  sourcesPerPass?: number;
  passBudgetMs?: number;
  leaseMs?: number;
  requestBudget?: number;
  claimTimeoutMs?: number;
  /**
   * Fork (finance) phase 2: whether claims make the providers' returns reads. Default
   * `BUSINESS_FINANCE_FEATURES.returns`, so the phase-2 rows stay empty until the phase ships (§2.1).
   */
  returnsReads?: boolean;
  /** Phase 2: no returns read starts after this long into a claim (application clock). */
  returnsTimeBudgetMs?: number;
}

/** Phase 2: the returns reads of a claim (present only when the claim planned some). */
export interface BusinessPullReturnsOutcome {
  /** Reads made in this claim. */
  reads: number;
  /** Reads of the day left for the next pass (the request or time budget ended, or a read failed). */
  left: boolean;
  /** Phase-3 integration, decision 2: a long-term read failed (recorded for the long-term view only). */
  longTermFailure?: PullFailure["code"];
}

/** How a claim ended, for tests and logs (no amounts). */
export type BusinessPullOutcome =
  | { kind: "success"; windows: number; windowsLeft: boolean; returns?: BusinessPullReturnsOutcome }
  | { kind: "failure"; code: PullFailure["code"]; permanent: boolean; windows: number; returns?: BusinessPullReturnsOutcome }
  | { kind: "released" }
  | { kind: "dropped" };

/**
 * Fork (finance) DigitalOcean (doc §8.11): a provider's card proof merged into the stored `scope_proof` of the same kind
 * (another kind, a "Dene" of another service for example, is replaced), with the instant of the pull.
 */
function mergedProof(stored: Record<string, unknown> | null, proof: Record<string, unknown>, now: Date): Record<string, unknown> {
  const base = stored && stored.kind === proof.kind ? stored : {};
  return { ...base, ...proof, pulledAt: now.toISOString() };
}

interface FetchedWindow {
  window: BusinessPullWindow;
  batch: BusinessPulledBatch;
}

/** Phase 2: the returns side of a claim's outcome write. */
interface ClaimReturns {
  /** Batches of the claim's reads, written after the windows, each in its own savepoint. */
  batches: BusinessReturnsBatch[];
  /** Reads planned for the day and not made yet. */
  left: boolean;
  /** Reads made; null when the claim planned none (the outcome then carries no `returns`). */
  reads: number | null;
  /** Filled by the outcome write: the reads whose batch the writer refused. */
  refusedKeys: string[];
  /**
   * Phase-3 integration, decision 2: the failure of a long-term read of the claim (the provider's) or of a long-term batch
   * (the writer's, filled by the outcome write); never the claim's own failure.
   */
  longTermFailure: PullFailure | null;
  /**
   * Fork (finance) plan 2026-12-04 Faz 1: the claim's insight reads and their as-of day, for the insight writer; and the
   * failures of insight reads (the provider's, or the writer's refusal filled by the outcome write). Never the claim's own
   * failure: the source's status, failure count and deadline do not see them.
   */
  insights: BusinessInsightReadResult[];
  insightDay: BusinessDay | null;
  insightFailures: Array<{ key: string; code: string }>;
  /** Whether returns reads other than insight reads are left for the day (`left` once an insight write failed). */
  leftBesidesInsights: boolean;
  /** Filled by the outcome write: an insight read the writer refused (the source makes no insight read again that day). */
  insightWriteFailed: boolean;
}
const noReturns = (): ClaimReturns => ({
  batches: [], left: false, reads: null, refusedKeys: [], longTermFailure: null, insights: [], insightDay: null, insightFailures: [],
  leftBesidesInsights: false, insightWriteFailed: false,
});

/** The earlier of two days; null only when both are null. */
function earlierDay(a: BusinessDay | null, b: BusinessDay | null): BusinessDay | null {
  if (a === null) return b;
  if (b === null) return a;
  return a < b ? a : b;
}

export function businessFinancePullService(db: Db, options: BusinessFinancePullServiceOptions = {}) {
  const clock = options.now ?? (() => new Date());
  const providers = options.providers ?? DEFAULT_PROVIDERS;
  const resolveKey = options.resolveKey ?? ((reader: Db, source: SourceRow) => resolveBusinessSourceKey(reader, source));
  const sourcesPerPass = options.sourcesPerPass ?? BUSINESS_PULL_SOURCES_PER_PASS;
  const passBudgetMs = options.passBudgetMs ?? BUSINESS_PULL_PASS_BUDGET_MS;
  const leaseMs = options.leaseMs ?? BUSINESS_PULL_LEASE_MS;
  const requestBudget = options.requestBudget ?? BUSINESS_PULL_REQUEST_BUDGET;
  const claimTimeoutMs = options.claimTimeoutMs ?? BUSINESS_PULL_CLAIM_TIMEOUT_MS;
  const returnsReads = options.returnsReads ?? BUSINESS_FINANCE_FEATURES.returns;
  const returnsTimeBudgetMs = options.returnsTimeBudgetMs ?? Math.min(BUSINESS_PULL_RETURNS_TIME_BUDGET_MS, Math.floor(claimTimeoutMs / 2));
  // Phase 2: which of a day's returns reads this process already wrote, per source (rebuilt after a restart).
  const returnsProgress = createBusinessReturnsProgress();
  // Phase-3 integration, decision 2: the day a source's long-term read failed; it makes no other one that day.
  const longTermFailedDays = new Map<string, BusinessDay>();
  // Fork (finance) plan 2026-12-04 Faz 1: the day an insight write of a source was refused (no insight read that day; a
  // restart forgets it).
  const insightFailedDays = new Map<string, BusinessDay>();

  const eligibleSources = () =>
    db
      .select({ id: businessDataSources.id, companyId: businessDataSources.companyId })
      .from(businessDataSources)
      .innerJoin(companies, eq(companies.id, businessDataSources.companyId))
      .innerJoin(businessFinanceSettings, eq(businessFinanceSettings.companyId, businessDataSources.companyId));

  async function readTimeZone(reader: Db | DbTransaction, companyId: string): Promise<string> {
    const [row] = await reader
      .select({ timeZone: businessFinanceSettings.timeZone })
      .from(businessFinanceSettings)
      .where(eq(businessFinanceSettings.companyId, companyId));
    return row?.timeZone ?? BUSINESS_FINANCE_DEFAULT_TIME_ZONE;
  }

  // A token without an expiry cannot be held by anyone (every claim sets both); it never blocks a due source.
  const leaseFree = (now: Date) => or(
    isNull(businessDataSources.leaseToken),
    isNull(businessDataSources.leaseExpiresAt),
    lte(businessDataSources.leaseExpiresAt, now),
  );

  /**
   * Claim the earliest due eligible source: `next_pull_at <= now` and a free or expired lease, with a guarded
   * update that sets the lease and `last_attempt_at`. One row at a time, so leases never age while queued.
   * `exclude` holds the sources this pass already pulled: one with windows left continues on the next pass.
   */
  async function claimNextDue(now: Date, token: string, exclude: readonly string[] = []): Promise<SourceRow | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const [due] = await eligibleSources()
        .where(and(
          businessPullEligible(),
          lte(businessDataSources.nextPullAt, now),
          leaseFree(now),
          ...(exclude.length > 0 ? [notInArray(businessDataSources.id, [...exclude])] : []),
        ))
        .orderBy(asc(businessDataSources.nextPullAt))
        .limit(1);
      if (!due) return null;
      const [claimed] = await db
        .update(businessDataSources)
        .set({ leaseToken: token, leaseExpiresAt: new Date(now.getTime() + leaseMs), lastAttemptAt: now })
        .where(and(
          eq(businessDataSources.id, due.id),
          eq(businessDataSources.companyId, due.companyId),
          eq(businessDataSources.mode, "server_pull"),
          isNull(businessDataSources.archivedAt),
          lte(businessDataSources.nextPullAt, now),
          leaseFree(now),
        ))
        .returning();
      if (claimed) return claimed;
    }
    return null;
  }

  /** The earliest stored deadline over eligible rows, lease-aware; null when nothing is eligible. */
  async function nextDeadline(): Promise<number | null> {
    const [row] = await db
      .select({
        at: sql<Date | string | null>`min(greatest(${businessDataSources.nextPullAt}, case when ${businessDataSources.leaseToken} is not null then ${businessDataSources.leaseExpiresAt} end))`,
      })
      .from(businessDataSources)
      .innerJoin(companies, eq(companies.id, businessDataSources.companyId))
      .innerJoin(businessFinanceSettings, eq(businessFinanceSettings.companyId, businessDataSources.companyId))
      .where(businessPullEligible());
    if (!row) throw new Error("Finance pull deadline query returned no result");
    if (row.at === null || row.at === undefined) return null;
    const at = new Date(row.at).getTime();
    if (!Number.isFinite(at)) throw new Error("Invalid finance pull deadline");
    return at;
  }

  /** Abort (shutdown): release the lease, keep `failure_count`, pull again at the next start (§8.3). */
  async function release(source: SourceRow, token: string): Promise<void> {
    const now = clock();
    await db
      .update(businessDataSources)
      .set({ leaseToken: null, leaseExpiresAt: null, nextPullAt: now, updatedAt: now })
      .where(and(
        eq(businessDataSources.id, source.id),
        eq(businessDataSources.companyId, source.companyId),
        eq(businessDataSources.leaseToken, token),
        isNotNull(businessDataSources.nextPullAt),
      ));
  }

  /** Clear a lease without touching the schedule (the source left eligibility while it was pulled). */
  async function clearLease(reader: Db | DbTransaction, source: SourceRow, token: string, now: Date): Promise<void> {
    await reader
      .update(businessDataSources)
      .set({ leaseToken: null, leaseExpiresAt: null, updatedAt: now })
      .where(and(eq(businessDataSources.id, source.id), eq(businessDataSources.companyId, source.companyId), eq(businessDataSources.leaseToken, token)));
  }

  /**
   * The outcome write (§8.3): one transaction locks the source (per-source advisory lock, then the row); when
   * the lease no longer matches or `next_pull_at` is null (disconnected meanwhile) the result is dropped.
   * Fetched windows are written through the batch writer; then either the success fields (next local pull
   * time, or now while windows remain) or the failure fields (backoff; a permanent failure stops pulling; a
   * permanent failure or refused data moves the source to `error` and logs `business_finance.source_error`
   * once per transition into it). The worker's own writes never notify.
   *
   * Fork (finance) "Şu günden yeniden çek": `resendNext` is where the re-read stands after this claim
   * (`nextResendFrom`). Both writes store it explicitly after the batches: the cursor is the pull's own (the batch writer
   * moves `resend_from` only for device batches, §6.6.8), so a re-read that needs several claims keeps its place. When the
   * owner asked for a re-read or a new history range while the claim ran (`resend_from` or `backfill_from` changed),
   * their value is kept, but a re-read day never later than this claim's cursor (it may hold an outage gap the capped
   * regular window left, `gap`), and a success pulls again at once. A claim that opens the re-read for an outage gap
   * (or moves it back to one) logs `business_finance.resend_requested { sourceId, from, to }` as the system (`to`: the
   * gap's last day), so the source card's re-read progress starts at the gap and its coverage and backfill progress
   * do not count the gap's unread days (review 1a decision 6).
   *
   * Fork (finance) phase 2: the claim's returns batches (`returns.batches`: cohorts and the funnel) follow the windows,
   * each in its own savepoint with what it replaces. A batch the writer refuses costs only its own rows: its reads go
   * back to the day's list (`returns.refusedKeys`) and the claim fails with the refusal's code (§8.5), while the windows
   * stay written. Reads left for the day (`returns.left`) continue on the next pass like windows left.
   */
  async function writeOutcome(
    source: SourceRow,
    token: string,
    fetched: FetchedWindow[],
    failure: PullFailure | null,
    windowsLeft: boolean,
    resendNext: BusinessDay | null,
    gap: { from: BusinessDay; to: BusinessDay } | null,
    returns: ClaimReturns = noReturns(),
  ): Promise<BusinessPullOutcome> {
    const publications: ActivityPublication[] = [];
    const outcome = await db.transaction(async (trx): Promise<BusinessPullOutcome> => {
      const tx = trx as unknown as Db;
      await lockBusinessSourceForIngest(tx, source.id);
      const [locked] = await tx
        .select()
        .from(businessDataSources)
        .where(and(eq(businessDataSources.id, source.id), eq(businessDataSources.companyId, source.companyId)))
        .for("update");
      const now = clock();
      if (!locked || locked.leaseToken !== token) return { kind: "dropped" };
      if (locked.nextPullAt === null) {
        await clearLease(tx, locked, token, now);
        return { kind: "dropped" };
      }
      const resendAskedMeanwhile = locked.resendFrom !== source.resendFrom;
      const replanned = resendAskedMeanwhile || locked.backfillFrom !== source.backfillFrom;
      // A request made meanwhile never moves the cursor past days this claim did not read (an outage gap included).
      const resendFrom = resendAskedMeanwhile ? earlierDay(locked.resendFrom, resendNext) : resendNext;
      let cursor = locked.backfillCursor;
      // Fork (finance) DigitalOcean (doc §8.11): a window may name what it replaces (a month without an invoice and without
      // a readable preview replaces nothing) and a card proof, merged into `scope_proof` below (the last one wins).
      let proof: Record<string, unknown> | null = null;
      // A month-aligned provider's regular windows are whole months too (the previous month among them), so they also
      // reach down the backfill: a backfill month folded into a regular one still moves the cursor (doc §8.11.4).
      const monthAligned = providers[locked.service as BusinessSourceService]?.monthAlignedWindows === true && locked.backfillFrom !== null;
      for (const { window, batch: pulled } of fetched) {
        const { replaces, proof: windowProof, ...batch } = pulled;
        await ingestBusinessBatch(tx, publications, {
          companyId: locked.companyId,
          source: locked,
          writer: { kind: "pull", leaseToken: token },
          batch,
          now,
          ...(replaces ? { replaces } : {}),
        });
        if (windowProof) proof = { ...(proof ?? {}), ...windowProof };
        if ((window.kind === "backfill" || (monthAligned && window.kind === "regular")) && (cursor === null || window.from < cursor)) cursor = window.from;
      }
      const proofUpdate = proof === null ? {} : { scopeProof: mergedProof(locked.scopeProof, proof, now) };
      let returnsRefusal: PullFailure | null = null;
      for (const entry of returns.batches) {
        const own: ActivityPublication[] = [];
        try {
          await tx.transaction(async (savepoint) => {
            await ingestBusinessBatch(savepoint as unknown as Db, own, {
              companyId: locked.companyId,
              source: locked,
              writer: { kind: "pull", leaseToken: token },
              batch: entry.batch,
              now,
              replaces: entry.replaces,
            });
          });
          publications.push(...own);
        } catch (error) {
          const code = businessIngestErrorCode(error);
          if (code === null) throw error;
          returns.refusedKeys.push(...entry.itemKeys);
          const refusal = refusalFailure(code);
          if (refusal === "release") continue;
          // Decision 2 of the phase-3 integration: a refused long-term batch is the long-term view's, not the claim's.
          if (entry.longTerm) returns.longTermFailure ??= refusal;
          else returnsRefusal ??= refusal;
        }
      }
      // Fork (finance) plan 2026-12-04 Faz 1: each insight read in its own savepoint. Whatever stops a read's write (a row
      // that does not fit its read, a check the database enforces, a bug) rolls back only that read; it never fails the
      // claim, whose windows and returns stay written. The source makes no further insight read that day (no claim loop:
      // the deadline follows the other reads only), and the refused read goes back to the day's list.
      if (returns.insights.length > 0 && returns.insightDay !== null) {
        const counts = emptyBusinessInsightWriteCounts();
        let written = 0;
        for (const result of returns.insights) {
          const key = `insight:${businessInsightReadKey(result.read)}`;
          try {
            const own = await tx.transaction(async (savepoint) => writeBusinessInsightRead(savepoint as unknown as Db, {
              source: locked, result, asOfDay: returns.insightDay!, now,
            }));
            for (const kind of Object.keys(counts) as Array<keyof typeof counts>) counts[kind] += own[kind];
            written += 1;
          } catch (error) {
            const pgCode = safeErrorCodes(error).pgCode;
            returns.refusedKeys.push(key);
            returns.insightFailures.push({
              key,
              code: error instanceof BusinessInsightRowError ? "row_mismatch" : pgCode ? `pg_${pgCode}` : "write_failed",
            });
            returns.insightWriteFailed = true;
            logger.warn({ sourceId: locked.id, code: pgCode ?? (error instanceof Error ? error.name : "unknown") }, "Finance insight write failed; the source's pull is unaffected");
          }
        }
        if (written > 0) await recordBusinessInsightsPulled(tx, publications, { source: locked, asOfDay: returns.insightDay, reads: written, counts });
        if (returns.insightWriteFailed) returns.left = returns.leftBesidesInsights;
      }
      if (returns.insightFailures.length > 0) {
        await logActivity(tx, {
          companyId: locked.companyId,
          actorType: "system",
          actorId: "business-finance-pull",
          action: "business_finance.insight_read_failed",
          entityType: "business_data_source",
          entityId: locked.id,
          details: { sourceId: locked.id, count: returns.insightFailures.length, failures: returns.insightFailures.slice(0, 20) },
        }, publications);
      }
      if (returns.longTermFailure) {
        await recordBusinessLongTermReadFailure(tx, publications, {
          companyId: locked.companyId,
          sourceId: locked.id,
          code: returns.longTermFailure.code,
          now,
        });
      }
      const returnsOutcome = returns.reads === null ? {} : {
        returns: {
          reads: returns.reads,
          left: returns.left,
          ...(returns.longTermFailure ? { longTermFailure: returns.longTermFailure.code } : {}),
        },
      };
      const claimFailure = failure ?? returnsRefusal;
      if (gap !== null && resendFrom !== null && (locked.resendFrom === null || gap.from < locked.resendFrom)) {
        // The re-read now starts at an outage gap: logged like a request (an id and days only, H11), with the gap's last
        // day, so the card counts the days the re-read has not reached yet as missing.
        await logActivity(tx, {
          companyId: locked.companyId,
          actorType: "system",
          actorId: "business-finance-pull",
          action: "business_finance.resend_requested",
          entityType: "business_data_source",
          entityId: locked.id,
          details: { sourceId: locked.id, from: gap.from, to: gap.to },
        }, publications);
      }
      if (claimFailure) {
        const intoError = businessPullFailureShowsError(claimFailure);
        await tx
          .update(businessDataSources)
          .set({
            leaseToken: null,
            leaseExpiresAt: null,
            failureCount: locked.failureCount + 1,
            statusCode: claimFailure.code,
            lastError: claimFailure.message,
            nextPullAt: businessPullRetryAt(claimFailure, locked.failureCount, now),
            ...(intoError ? { connectionStatus: "error" } : {}),
            backfillCursor: cursor,
            resendFrom,
            ...proofUpdate,
            updatedAt: now,
          })
          .where(and(eq(businessDataSources.id, locked.id), eq(businessDataSources.companyId, locked.companyId)));
        if (intoError && locked.connectionStatus !== "error") {
          await logActivity(tx, {
            companyId: locked.companyId,
            actorType: "system",
            actorId: "business-finance-pull",
            action: "business_finance.source_error",
            entityType: "business_data_source",
            entityId: locked.id,
            details: { sourceId: locked.id, code: claimFailure.code },
          }, publications);
        }
        return { kind: "failure", code: claimFailure.code, permanent: claimFailure.permanent, windows: fetched.length, ...returnsOutcome };
      }
      const timeZone = await readTimeZone(tx, locked.companyId);
      await tx
        .update(businessDataSources)
        .set({
          leaseToken: null,
          leaseExpiresAt: null,
          failureCount: 0,
          statusCode: null,
          lastError: null,
          connectionStatus: "connected",
          ...(locked.connectionStatus !== "connected" ? { connectedAt: now } : {}),
          backfillCursor: cursor,
          resendFrom,
          ...proofUpdate,
          // Windows left (request budget, re-read or backfill), returns reads left for the day (phase 2), or a new
          // owner request: continue on the next pass (the 5-second overdue clamp).
          nextPullAt: windowsLeft || returns.left || replanned ? now : nextDailyPullAt(timeZone, locked.pullLocalTime, now),
          updatedAt: now,
        })
        .where(and(eq(businessDataSources.id, locked.id), eq(businessDataSources.companyId, locked.companyId)));
      return { kind: "success", windows: fetched.length, windowsLeft, ...returnsOutcome };
    });
    for (const publication of publications) publishActivity(publication);
    return outcome;
  }

  /** A batch the writer refused (§6.6): stop on broken locks, retry a missing rate, cap a provider bug. */
  function refusalFailure(code: string): PullFailure | "release" {
    if (code === "currency_changed" || code === "timezone_changed" || code === "fx_rate_missing") return businessPullFailure(code);
    if (code === "business_finance_disabled" || code === "source_not_accepting" || code === "not_found") return "release";
    return businessPullFailure("response_shape");
  }

  /**
   * Pull one claimed source and record the outcome. Provider problems never throw; database problems do.
   *
   * Fork (finance) phase 2: once every window of the claim is pulled, the claim spends what is left of its request budget
   * (and at most `returnsTimeBudgetMs` into the claim) on the day's returns reads (`loadBusinessReturnsItems`: cohorts
   * per campaign, then the funnel per install day, then the older install days not read yet), one request each through
   * the provider's spacer. Reads left continue on the next pass when this claim made at least one (no claim loops
   * without progress); the reads written are remembered for the day (`returnsProgress`), and a failed read goes last.
   */
  async function pullOne(source: SourceRow, token: string, signal: AbortSignal): Promise<BusinessPullOutcome> {
    const fetched: FetchedWindow[] = [];
    let failure: PullFailure | null = null;
    let windowsLeft = false;
    // The claim's windows in pull order; the re-read cursor moves past the fetched ones (`nextResendFrom`). The re-read
    // starts at the owner's day or at an outage gap the capped regular window leaves, whichever is earlier.
    let windows: BusinessPullWindow[] = [];
    let resendStart: BusinessDay | null = source.resendFrom;
    let gap: { from: BusinessDay; to: BusinessDay } | null = null;
    // Phase 2: the day of the returns reads, the reads planned (in claim order), those made and the one that failed.
    let returnsDay: BusinessDay | null = null;
    let returnsPlanned: BusinessReturnsItem[] = [];
    const returnsMade: BusinessReturnsRead[] = [];
    let returnsFailedKey: string | null = null;
    // Fork (finance, 2026-12-04): the reads that answered in an unknown shape, and the first such failure (see below).
    const returnsShapeFailedKeys: string[] = [];
    let returnsShapeFailure: PullFailure | null = null;
    // Phase-3 integration, decision 2: a long-term read that failed (the claim goes on without the day's other ones).
    let longTermFailure: PullFailure | null = null;
    let longTermFailedKey: string | null = null;
    // Fork (finance) plan 2026-12-04 Faz 1: insight reads that failed, and which ones the claim stops making: every one
    // after the provider was down or limiting; the reads of one kind (curves, retention, events, keyword weeks) after any
    // other failure but an unknown answer shape (that read only). What a failure stops waits for the next day's plan.
    const insightFailures: Array<{ key: string; code: string }> = [];
    let insightsStopped = false;
    const stoppedInsightReads = new Set<string>();
    const insightBlocked = (item: BusinessReturnsItem) =>
      item.kind === "insight" && (insightsStopped || stoppedInsightReads.has(item.insight.read));
    let attemptAt = clock();
    const claimSignal = AbortSignal.any([signal, AbortSignal.timeout(claimTimeoutMs)]);
    const provider = providers[source.service as BusinessSourceService];
    /** A provider error → its failure, or `released` once a shutdown abort released the lease. */
    const classify = async (error: unknown): Promise<PullFailure | "released"> => {
      if (signal.aborted) {
        await release(source, token);
        return "released";
      }
      if (error instanceof BusinessPullError) return error.failure;
      if (claimSignal.aborted) return businessPullFailure("provider_unavailable");
      // Not a classified provider error: most likely a response our parser did not foresee.
      const unexpected = businessPullFailure("response_shape");
      logger.warn({ sourceId: source.id, code: unexpected.code, err: error instanceof Error ? error.name : "unknown" }, "Finance pull hit an unexpected error");
      return unexpected;
    };
    if (!provider) {
      failure = { ...businessPullFailure("bad_request"), permanent: true };
    } else {
      const timeZone = await readTimeZone(db, source.companyId);
      const key = await resolveKey(db, source);
      if (!key.ok) {
        failure = businessPullFailure(key.code);
      } else {
        attemptAt = clock();
        // The batch writer refuses windows older than UTC today − 400 days (§6.6.4).
        const oldestDay = addDays(localDay(attemptAt, "UTC"), -BUSINESS_INGEST_LIMITS.maxPastDays);
        const claimState = provider.createClaimState();
        // Fork (finance) AppsFlyer (doc §8.9): a provider may spend less of the claim's budget on windows, and read its
        // days in its own report zone (AppsFlyer: UTC), so its yesterday and windows are that zone's.
        let budget = Math.min(requestBudget, provider.claimRequestBudget ?? requestBudget);
        const reportZone = provider.reportTimeZone ?? timeZone;
        try {
          const windowsInput = {
            asOfDay: asOfDay(attemptAt, reportZone),
            lastDataDay: source.lastDataDay,
            backfillFrom: source.backfillFrom,
            backfillCursor: source.backfillCursor,
            resendFrom: source.resendFrom,
            oldestDay,
            maxWindowDays: provider.maxWindowDays(source.fieldMapping),
          };
          windows = pullWindows(windowsInput);
          // AppsFlyer: no window shorter than its daily-quota range (a 1–2 day range shares the one-call-a-minute bucket).
          if (provider.minWindowDays) windows = widenPullWindows(windows, provider.minWindowDays, windowsInput);
          // AdMob and DigitalOcean (design note §2.4): nothing before the source's history start, which it owns from on.
          // DigitalOcean (doc §8.11): whole UTC months, the previous month re-read every day until its invoice comes.
          const historyFrom = provider.readsFromHistoryStart ? source.backfillFrom : null;
          if (provider.monthAlignedWindows) windows = monthAlignPullWindows(windows, { ...windowsInput, historyFrom });
          else if (historyFrom) windows = clipPullWindowsToHistory(windows, historyFrom);
          resendStart = pullResendFrom(windowsInput);
          gap = pullOutageGap(windowsInput);
          const planned: BusinessPullWindow[] = [];
          for (const window of windows) {
            const cost = provider.requestsForWindow(source.fieldMapping, window);
            if (planned.length > 0 && cost > budget) break;
            planned.push(window);
            budget -= cost;
          }
          windowsLeft = planned.length < windows.length;
          for (const window of planned) {
            const batch = await provider.pullWindow({
              apiKey: key.value,
              appId: source.providerAppId,
              sourceId: source.id,
              projectNames: source.providerProjectNames,
              timeZone,
              fieldMapping: source.fieldMapping,
              window: { from: window.from, to: window.to },
              batchKey: `pull:${source.id}:${window.from}:${window.to}:${attemptAt.toISOString()}`,
              signal: claimSignal,
              fetcher: options.fetcher,
              claimState,
            });
            fetched.push({ window, batch });
          }
        } catch (error) {
          const classified = await classify(error);
          if (classified === "released") return { kind: "released" };
          failure = classified;
          windowsLeft = true;
        }
        const reader = provider.returns;
        if (reader && returnsReads && failure === null && !windowsLeft) {
          // Planning reads the database outside the provider's error handling: a database problem throws, as everywhere
          // in the pull, and is never mistaken for a provider answer.
          returnsDay = asOfDay(attemptAt, timeZone);
          // Review 2, decision D: a read made earlier today is due again after an owner's re-pull of its days (or its
          // screen's new mapping), so "Şu günden yeniden çek" reaches the returns data at once.
          const day = await loadBusinessReturnsItems(db, source, { asOfDay: returnsDay, oldestDay, timeZone, reader });
          returnsPlanned = returnsProgress.pending(source.id, returnsDay, day.items, day.readSince);
          // Decision 2 of the phase-3 integration: after a failed long-term read the source makes no other one that day.
          if (longTermFailedDays.get(source.id) === returnsDay) returnsPlanned = returnsPlanned.filter((item) => !isBusinessLongTermItem(item));
          // Plan 2026-12-04 Faz 1: after a refused insight write the source makes no insight read that day.
          if (insightFailedDays.get(source.id) === returnsDay) returnsPlanned = returnsPlanned.filter((item) => item.kind !== "insight");
          let current: BusinessReturnsItem | null = null;
          try {
            for (const item of returnsPlanned) {
              const longTerm = isBusinessLongTermItem(item);
              if (longTerm && longTermFailure !== null) continue;
              if (insightBlocked(item)) continue;
              if (budget < reader.requestsPerRead || clock().getTime() - attemptAt.getTime() >= returnsTimeBudgetMs) break;
              budget -= reader.requestsPerRead;
              current = item;
              const call = { apiKey: key.value, timeZone, signal: claimSignal, fetcher: options.fetcher, claimState };
              try {
                if (item.kind === "cohort") {
                  const range = { installFrom: item.installFrom, installTo: item.installTo, asOfDay: returnsDay };
                  // Fork (finance) phase 3 (`pull-long-term.ts`): a long-term read names its ages, and the app's read (no
                  // campaign key) is planned only when the reader has `appCohorts`.
                  const cohorts = item.campaignKey === null
                    ? await reader.appCohorts!({ ...call, ...range, ages: item.ages ?? BUSINESS_LONG_TERM_COHORT_AGES })
                    : await reader.campaignCohorts({ ...call, ...range, campaignKey: item.campaignKey, ...(item.ages ? { ages: item.ages } : {}) });
                  returnsMade.push({ item, cohorts });
                } else if (item.kind === "screen") {
                  // Phase-2 integration, decision 2: planned only when the reader has a screen read.
                  const measures = await reader.screenRevenue!({
                    ...call, fieldMapping: source.fieldMapping, filter: item.filter, externalId: item.screenKey, from: item.from, to: item.to,
                  });
                  returnsMade.push({ item, measures });
                } else if (item.kind === "insight") {
                  // Plan 2026-12-04 Faz 1: planned only when the reader has an insight read.
                  returnsMade.push({ item, insights: await reader.insight!({ ...call, read: item.insight, asOfDay: returnsDay }) });
                } else {
                  returnsMade.push({ item, measures: await reader.installDayFunnel({ ...call, installDay: item.installDay }) });
                }
              } catch (error) {
                // Fork (finance) plan 2026-12-04 Faz 1: an insight read's failure is the insight data's, never the source's.
                if (item.kind === "insight") {
                  const classified = await classify(error);
                  if (classified === "released") return { kind: "released" };
                  insightFailures.push({ key: businessReturnsItemKey(item), code: classified.code });
                  if (classified.code === "provider_unavailable" || classified.code === "rate_limited") insightsStopped = true;
                  else if (classified.code !== "response_shape") stoppedInsightReads.add(item.insight.read);
                  current = null;
                  continue;
                }
                // Fork (finance, 2026-12-04): an answer of an unknown shape fails only its own read. The claim goes on with
                // the day's other reads (older install days, the long term), then fails with that code, so the source still
                // shows the problem, and the read is retried last. On 2026-12-04 one funnel shape had stopped every claim at
                // its first funnel read for days: the cohort backfill and the long-term reads never ran. Any other failure
                // (the provider down, a refused key, a rate limit) still ends the claim's reads at once.
                if (!longTerm && error instanceof BusinessPullError && error.failure.code === "response_shape") {
                  returnsShapeFailure ??= error.failure;
                  returnsShapeFailedKeys.push(businessReturnsItemKey(item));
                  current = null;
                  continue;
                }
                // Decision 2 of the phase-3 integration: a long-term read's unverified request body that fails (an error, or
                // an answer of an unknown shape) never touches the source's status, failure count or deadline.
                if (!longTerm) throw error;
                const classified = await classify(error);
                if (classified === "released") return { kind: "released" };
                longTermFailure = classified;
                longTermFailedKey = businessReturnsItemKey(item);
              }
              current = null;
            }
          } catch (error) {
            const classified = await classify(error);
            if (classified === "released") return { kind: "released" };
            failure = classified;
            returnsFailedKey = current === null ? null : businessReturnsItemKey(current);
          }
          failure ??= returnsShapeFailure;
        }
      }
    }

    const madeKeys = new Set(returnsMade.map((read) => businessReturnsItemKey(read.item)));
    const failedInsightKeys = new Set(insightFailures.map((entry) => entry.key));
    const returns: ClaimReturns = returnsPlanned.length === 0 ? noReturns() : {
      batches: businessReturnsBatches(source.id, attemptAt, returnsMade),
      // Only a claim that made progress continues at once: a budget spent on windows waits for the next claim. After a
      // failed long-term read the day's other long-term reads are not left for a pass (decision 2 of the integration).
      left: returnsMade.length > 0 && returnsPlanned.some((item) =>
        !madeKeys.has(businessReturnsItemKey(item)) && !(longTermFailure !== null && isBusinessLongTermItem(item))
        // Plan 2026-12-04 Faz 1: an insight read that failed, or that a failure stopped, never brings the deadline forward.
        && !(item.kind === "insight" && (insightBlocked(item) || failedInsightKeys.has(businessReturnsItemKey(item))))),
      reads: returnsMade.length,
      refusedKeys: [],
      longTermFailure,
      insights: returnsMade.flatMap((read) => (read.item.kind === "insight" && read.insights ? [{ read: read.item.insight, rows: read.insights }] : [])),
      insightDay: returnsDay,
      insightFailures,
      leftBesidesInsights: returnsMade.length > 0 && returnsPlanned.some((item) =>
        item.kind !== "insight" && !madeKeys.has(businessReturnsItemKey(item)) && !(longTermFailure !== null && isBusinessLongTermItem(item))),
      insightWriteFailed: false,
    };
    let returnsWritten = false;
    let outcome: BusinessPullOutcome;
    try {
      const resendNext = nextResendFrom({ resendFrom: resendStart, windows, fetched: fetched.length });
      outcome = await writeOutcome(source, token, fetched, failure, windowsLeft, resendNext, gap, returns);
      returnsWritten = outcome.kind === "success" || outcome.kind === "failure";
    } catch (error) {
      const code = businessIngestErrorCode(error);
      if (code === null) throw error;
      // The batch writer refused a window: nothing of this claim was written (`last_data_day` too, so the next claim
      // finds an outage gap again).
      const refusal = refusalFailure(code);
      if (refusal === "release") {
        await clearLease(db, source, token, clock());
        return { kind: "released" };
      }
      outcome = await writeOutcome(source, token, [], refusal, true, source.resendFrom, null);
    }
    if (returnsWritten && returnsDay !== null) {
      // The day's progress: written reads are done; a failed read and the reads of a refused batch are retried last.
      const refused = new Set(returns.refusedKeys);
      returnsProgress.record(source.id, returnsDay, {
        done: returnsMade.map((read) => businessReturnsItemKey(read.item)).filter((key) => !refused.has(key)),
        failed: [
          ...returns.refusedKeys,
          ...returnsShapeFailedKeys,
          ...insightFailures.map((entry) => entry.key),
          ...(returnsFailedKey === null ? [] : [returnsFailedKey]),
          ...(longTermFailedKey === null ? [] : [longTermFailedKey]),
        ],
        // The claim's start: a re-pull asked while it ran is newer, so its reads are made again by the next claim.
        at: attemptAt.getTime(),
      });
    }
    if (returns.insightWriteFailed && returnsDay !== null) insightFailedDays.set(source.id, returnsDay);
    if (returns.longTermFailure && returnsDay !== null) {
      // Decision 2 of the phase-3 integration: no other long-term read of this source today (a restart forgets it).
      longTermFailedDays.set(source.id, returnsDay);
      logger.warn({ sourceId: source.id, code: returns.longTermFailure.code }, "Finance long-term read failed; the source's daily pull is unaffected");
    }
    if (outcome.kind === "failure") {
      logger.warn({ sourceId: source.id, code: outcome.code }, "Finance source pull failed");
    }
    // Fork (finance) plan 2026-12-04 Faz 2/4: once the insight rows are written, the product's weekly forecast snapshot (each
    // claim replaces the week's rows, so the week keeps its last claim's forecast; `forecast-snapshots.ts`). Outside the
    // claim's transaction; a failure is logged only.
    if (returnsWritten && returns.insights.length > 0 && !returns.insightWriteFailed && returnsDay !== null && source.projectId) {
      try {
        await recordBusinessForecastSnapshots(db, { companyId: source.companyId, projectId: source.projectId, asOfDay: returnsDay, now: clock() });
      } catch (error) {
        logger.warn({ sourceId: source.id, err: error instanceof Error ? error.name : "unknown" }, "Finance forecast snapshot failed; the source's pull is unaffected");
      }
    }
    return outcome;
  }

  /**
   * One pass (§8.3): up to 20 sources and 5 minutes; each claim is pulled and written before the next, and a
   * source is claimed at most once per pass (windows left continue on the next pass, after the 5-second clamp).
   */
  async function runDue(signal: AbortSignal): Promise<void> {
    const started = clock().getTime();
    const pulled: string[] = [];
    for (let count = 0; count < sourcesPerPass; count++) {
      if (signal.aborted || clock().getTime() - started >= passBudgetMs) return;
      const token = randomUUID();
      const source = await claimNextDue(clock(), token, pulled);
      if (!source) return;
      pulled.push(source.id);
      await pullOne(source, token, signal);
    }
  }

  return { runDue, nextDeadline, claimNextDue, pullOne };
}

export type BusinessFinancePullService = ReturnType<typeof businessFinancePullService>;
