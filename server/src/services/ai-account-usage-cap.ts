/**
 * Fork (owner decision 2026-12-02): an account's usage cap (`ai_accounts.usage_cap_percent`, set by its owner).
 *
 * Once the provider's latest reading (`provider_quota`, Claude Code's `rate_limit_event`) puts a window at or above
 * the cap, the account counts as limited (`limit_reason` `usage_cap`, `limit_source` `provider`) until that window
 * resets. Every run path then treats it like a provider limit: a fixed binding waits for the reset, an agent on the
 * automatic account order moves on (ai-account-auto-order.ts). A reading under the cap again, a raised or removed
 * cap, or the owner's "Clear limit" ends it (a clear lasts until the next reading).
 *
 * This module has no dependency on the pool service, so the service can apply a cap change itself.
 */
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db } from "@paperclipai/db";
import { aiAccountAgentBindings, aiAccountCompanyOrder, aiAccounts } from "@paperclipai/db";
import { normalizeAiAccountProviderQuota, type AiAccountProviderQuotaSnapshot } from "@paperclipai/shared";
import { logger } from "../middleware/logger.js";
import { logActivity } from "./activity-log.js";
import { wakeResourceWaits } from "./resource-waits/wake.js";

/** Activity actor of the usage cap and the automatic order. */
export const AI_ACCOUNT_AUTO_ORDER_ACTOR_ID = "ai-account-auto-order";
/** A window the provider gave no reset time counts for this long after its reading. */
export const USAGE_CAP_UNTIMED_WINDOW_MS = 60 * 60 * 1000;

/** `updated_at` that the lost-wake guard must notice: never equal to the value it replaces. */
function touched(column: AnyPgColumn, now: Date): SQL {
  return sql`greatest(${now.toISOString()}::timestamptz, ${column} + interval '1 microsecond')`;
}

/**
 * Until when an account's own usage cap holds it back, from its latest provider reading: the latest reset among
 * the windows at or above the cap (a `rejected` window counts as full). Null without a cap (none, or 100 % and up),
 * without a reading, or when every window is under the cap or has reset. A window without a reset time counts for
 * `USAGE_CAP_UNTIMED_WINDOW_MS` after the reading.
 */
export function usageCapUntil(input: {
  capPercent: number | null | undefined;
  quota: AiAccountProviderQuotaSnapshot | null | undefined;
  observedAt: Date | null | undefined;
  now: Date;
}): Date | null {
  const cap = input.capPercent;
  if (cap === null || cap === undefined || !Number.isFinite(cap) || cap >= 100) return null;
  if (!input.quota) return null;
  let until: Date | null = null;
  for (const window of input.quota.windows) {
    const used = window.status === "rejected" ? Math.max(100, window.usedPercent ?? 100) : window.usedPercent;
    if (used === null || used === undefined || used < cap) continue;
    const end = window.resetsAt
      ? new Date(window.resetsAt)
      : input.observedAt
        ? new Date(input.observedAt.getTime() + USAGE_CAP_UNTIMED_WINDOW_MS)
        : null;
    if (!end || !Number.isFinite(end.getTime()) || end.getTime() <= input.now.getTime()) continue;
    if (!until || end.getTime() > until.getTime()) until = end;
  }
  return until;
}

export interface UsageCapOutcome {
  /** The account is held back by its cap after this call. */
  capped: boolean;
  /** The account row changed (a cap limit set, moved or ended). */
  changed: boolean;
  until: Date | null;
}

/** Companies where an account's cap entries go: those that order it or have agents on it. */
async function companiesOfAccount(db: Db, accountId: string): Promise<string[]> {
  const ordered = await db.select({ companyId: aiAccountCompanyOrder.companyId }).from(aiAccountCompanyOrder)
    .where(eq(aiAccountCompanyOrder.accountId, accountId));
  const bound = await db.selectDistinct({ companyId: aiAccountAgentBindings.companyId }).from(aiAccountAgentBindings)
    .where(eq(aiAccountAgentBindings.accountId, accountId));
  return [...new Set([...ordered, ...bound].map((row) => row.companyId))];
}

/**
 * Sets, moves or ends the account's cap limit from its stored reading and cap. A cap limit never shortens another
 * limit in force; a cap limit already set follows the latest reading. Ending one wakes the account's waits. The
 * first cap limit of an episode is logged as `ai_account.usage_cap_reached` in the companies that use the account.
 */
export async function applyUsageCap(db: Db, accountId: string, now: Date): Promise<UsageCapOutcome> {
  const [account] = await db.select().from(aiAccounts).where(eq(aiAccounts.id, accountId));
  if (!account) return { capped: false, changed: false, until: null };
  const until = usageCapUntil({
    capPercent: account.usageCapPercent,
    quota: normalizeAiAccountProviderQuota(account.providerQuota),
    observedAt: account.providerQuotaObservedAt,
    now,
  });
  const nowText = now.toISOString();
  const capInForce = account.limitReason === "usage_cap" && account.exhaustedUntil !== null && account.exhaustedUntil.getTime() > now.getTime();
  if (until) {
    const untilText = until.toISOString();
    const rows = await db.update(aiAccounts).set({
      exhaustedUntil: until,
      limitReason: "usage_cap",
      limitSource: "provider",
      lastLimitedAt: capInForce ? account.lastLimitedAt : now,
      updatedAt: touched(aiAccounts.updatedAt, now),
    }).where(and(
      eq(aiAccounts.id, accountId),
      sql`(${aiAccounts.exhaustedUntil} is null or ${aiAccounts.exhaustedUntil} <= ${nowText}::timestamptz
        or ${aiAccounts.exhaustedUntil} < ${untilText}::timestamptz
        or (${aiAccounts.limitReason} = 'usage_cap' and ${aiAccounts.exhaustedUntil} <> ${untilText}::timestamptz))`,
    )).returning({ id: aiAccounts.id });
    if (rows.length > 0 && !capInForce) {
      const companyIds = await companiesOfAccount(db, accountId);
      await Promise.all(companyIds.map((companyId) => logActivity(db, {
        companyId,
        actorType: "system",
        actorId: AI_ACCOUNT_AUTO_ORDER_ACTOR_ID,
        action: "ai_account.usage_cap_reached",
        entityType: "ai_account",
        entityId: accountId,
        details: { capPercent: account.usageCapPercent, until: untilText },
      }).catch((error) => logger.warn({ err: error, accountId }, "failed to log a usage cap entry"))));
    }
    return { capped: true, changed: rows.length > 0, until };
  }
  if (capInForce) {
    const rows = await db.update(aiAccounts).set({
      exhaustedUntil: null,
      limitReason: null,
      limitSource: null,
      updatedAt: touched(aiAccounts.updatedAt, now),
    }).where(and(eq(aiAccounts.id, accountId), eq(aiAccounts.limitReason, "usage_cap"))).returning({ id: aiAccounts.id });
    if (rows.length > 0) {
      await wakeResourceWaits(db, { accountIds: [accountId] }, { now }).catch((error) => {
        logger.warn({ err: error, accountId }, "failed to wake waits after a usage cap ended");
      });
    }
    return { capped: false, changed: rows.length > 0, until: null };
  }
  return { capped: false, changed: false, until: null };
}
