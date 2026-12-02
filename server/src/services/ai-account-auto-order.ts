/**
 * Fork (owner decision 2026-12-02): the automatic Claude account order and usage caps.
 *
 * Owner: "Hesaplar arası otomatik geçecek bir yapı istiyorum … Kerem ve Salih hesaplarında %90'a kadar kullanım
 * limiti koyalım. Server token da sonuna kadar kullanabiliriz. Öncelik Server token, sonra Salih, en son Kerem."
 *
 * - **Usage cap** (`ai_accounts.usage_cap_percent`, set by the account's owner). Once the provider's latest reading
 *   (`provider_quota`, Claude Code's `rate_limit_event`) puts a window at or above the cap, the account counts as
 *   limited (`limit_reason` `usage_cap`, `limit_source` `provider`) until that window resets. Every run path then
 *   treats it like a provider limit: a fixed binding waits for the reset, an automatic one moves on. A reading under
 *   the cap again, a raised or removed cap, or the owner's "Clear limit" ends it.
 * - **Order** (`ai_account_company_order`) and **automatic bindings** (`ai_account_agent_bindings.auto_order`). The
 *   server keeps every automatic agent bound to the first account in its company's order that can serve it. The
 *   binding stays one `pool_account` row naming one account, so the planner, the waits, the device slots and the
 *   probe rule work unchanged, and a move wakes the agent's waits like a manual rebind. A running run keeps its
 *   account; the move applies from the next run.
 * - **The probe rule** stays: after an estimated or repeated limit has passed, one run tests the account first. So
 *   one automatic agent with work moves to such a higher-priority account while the others stay on the next one;
 *   when that run is served the limit clears and the rest follow.
 *
 * Moves are logged as `ai_account.binding_updated` by the system actor `ai-account-auto-order`.
 */
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Db } from "@paperclipai/db";
import { agents, aiAccountAgentBindings, aiAccountCompanyOrder, aiAccounts, heartbeatRuns } from "@paperclipai/db";
import type { DeploymentMode } from "@paperclipai/shared";
import { resolveDeploymentMode } from "../config-file.js";
import { logger } from "../middleware/logger.js";
import { logActivity } from "./activity-log.js";
import { checkAccountBinding, POOL_ACCOUNT_ADAPTER_TYPE, poolPlacementOf, recheckDeviceLimits } from "./ai-account-pool.js";
import { AI_ACCOUNT_AUTO_ORDER_ACTOR_ID, applyUsageCap as applyUsageCapOf, type UsageCapOutcome } from "./ai-account-usage-cap.js";
import { acquireBindingsLock, candidateDevicesForAgent } from "./execution-devices.js";
import { evaluateAccountPlan } from "./resource-waits/account-plan.js";
import { wakeResourceWaits } from "./resource-waits/wake.js";

export { AI_ACCOUNT_AUTO_ORDER_ACTOR_ID, usageCapUntil, USAGE_CAP_UNTIMED_WINDOW_MS, type UsageCapOutcome } from "./ai-account-usage-cap.js";

/** The scheduler's periodic check runs at most this often (time-based changes: a reset that passed). */
export const AUTO_ORDER_CHECK_INTERVAL_MS = 60 * 1000;
/** At most this many accounts in one company's order. */
export const AUTO_ORDER_MAX_ACCOUNTS = 20;

const PENDING_RUN_STATUSES = ["queued", "scheduled_retry"] as const;
const LIVE_RUN_STATUSES = ["queued", "running", "scheduled_retry"] as const;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type AccountRow = typeof aiAccounts.$inferSelect;

/** `updated_at` that the lost-wake guard must notice: never equal to the value it replaces. */
function touched(column: AnyPgColumn, now: Date): SQL {
  return sql`greatest(${now.toISOString()}::timestamptz, ${column} + interval '1 microsecond')`;
}

/** Whether the probe rule applies to an account whose limit has passed (spec 7.4, as `evaluateCredentialPlan`). */
export function accountNeedsProbe(account: Pick<AccountRow, "exhaustedUntil" | "limitSource" | "limitStrikes">): boolean {
  return account.exhaustedUntil !== null && (account.limitSource === "estimated" || account.limitStrikes > 0);
}

export interface AutoOrderMove {
  companyId: string;
  agentId: string;
  fromAccountId: string | null;
  toAccountId: string;
  /** `probe`: the one agent sent to test a higher-priority account after its limit passed. */
  role: "serve" | "probe";
}

export interface AutoOrderRebalanceInput {
  /** Only these companies (default: every company with an automatic agent). */
  companyIds?: readonly string[];
  /** Only companies whose order holds, or whose automatic agents use, one of these accounts. */
  accountIds?: readonly string[];
  /** Why, for the activity entries (`run_start`, `limit`, `usage_cap`, `limit_cleared`, `order_changed`, `check`, …). */
  reason?: string;
}

export interface AutoOrderRebalanceOutcome {
  moves: AutoOrderMove[];
}

export interface AiAccountAutoOrderOptions {
  now?: () => Date;
  deploymentMode?: DeploymentMode;
}

type AccountState = "usable" | "probe" | "probing" | "unusable";

interface OrderedAccount {
  accountId: string;
  account: AccountRow | null;
  state: AccountState;
}

export function createAiAccountAutoOrder(db: Db, options: AiAccountAutoOrderOptions = {}) {
  const clock = options.now ?? (() => new Date());
  let resolvedMode: { value: DeploymentMode | undefined } | null = options.deploymentMode ? { value: options.deploymentMode } : null;
  let lastCheckAt = 0;

  function deploymentMode(): DeploymentMode | undefined {
    if (!resolvedMode) {
      try {
        resolvedMode = { value: resolveDeploymentMode() };
      } catch (error) {
        logger.warn({ err: error }, "the automatic account order could not read the deployment mode");
        resolvedMode = { value: undefined };
      }
    }
    return resolvedMode.value;
  }

  /** The account's usage cap from its stored reading (see ai-account-usage-cap.ts). */
  async function applyUsageCap(accountId: string, at?: Date): Promise<UsageCapOutcome> {
    return applyUsageCapOf(db, accountId, at ?? clock());
  }

  async function companiesToRebalance(input: AutoOrderRebalanceInput): Promise<string[]> {
    const rows = await db.selectDistinct({ companyId: aiAccountAgentBindings.companyId }).from(aiAccountAgentBindings)
      .where(eq(aiAccountAgentBindings.autoOrder, true));
    let companyIds = rows.map((row) => row.companyId);
    if (input.companyIds) {
      const wanted = new Set(input.companyIds);
      companyIds = companyIds.filter((id) => wanted.has(id));
    }
    if (input.accountIds && input.accountIds.length > 0 && companyIds.length > 0) {
      const ordered = await db.selectDistinct({ companyId: aiAccountCompanyOrder.companyId }).from(aiAccountCompanyOrder)
        .where(and(inArray(aiAccountCompanyOrder.companyId, companyIds), inArray(aiAccountCompanyOrder.accountId, [...input.accountIds])));
      const bound = await db.selectDistinct({ companyId: aiAccountAgentBindings.companyId }).from(aiAccountAgentBindings)
        .where(and(
          inArray(aiAccountAgentBindings.companyId, companyIds),
          eq(aiAccountAgentBindings.autoOrder, true),
          inArray(aiAccountAgentBindings.accountId, [...input.accountIds]),
        ));
      const touchedCompanies = new Set([...ordered, ...bound].map((row) => row.companyId));
      companyIds = companyIds.filter((id) => touchedCompanies.has(id));
    }
    return companyIds;
  }

  async function liveProbe(tx: Tx, runId: string | null): Promise<boolean> {
    if (!runId) return false;
    const [row] = await tx.select({ id: heartbeatRuns.id }).from(heartbeatRuns)
      .where(and(eq(heartbeatRuns.id, runId), inArray(heartbeatRuns.status, [...LIVE_RUN_STATUSES])));
    return Boolean(row);
  }

  async function orderedAccounts(tx: Tx, companyId: string, now: Date): Promise<OrderedAccount[]> {
    const order = await tx.select({ accountId: aiAccountCompanyOrder.accountId }).from(aiAccountCompanyOrder)
      .where(eq(aiAccountCompanyOrder.companyId, companyId))
      .orderBy(asc(aiAccountCompanyOrder.position));
    const result: OrderedAccount[] = [];
    for (const entry of order) {
      const evaluation = await evaluateAccountPlan(tx, {
        companyId,
        accountId: entry.accountId,
        environment: null,
        now,
        deploymentMode: deploymentMode(),
      });
      const account = evaluation.account;
      let state: AccountState;
      if (!account || evaluation.reason !== null) state = "unusable";
      else if (accountNeedsProbe(account)) state = (await liveProbe(tx, account.limitProbeRunId)) ? "probing" : "probe";
      else state = "usable";
      result.push({ accountId: entry.accountId, account, state });
    }
    return result;
  }

  /** One company, in one transaction under the bindings lock. Returns the moves it wrote. */
  async function rebalanceCompany(companyId: string, now: Date): Promise<{ moves: AutoOrderMove[]; deviceIds: string[] }> {
    return db.transaction(async (tx) => {
      await acquireBindingsLock(tx);
      const bindings = await tx.select().from(aiAccountAgentBindings)
        .where(and(
          eq(aiAccountAgentBindings.companyId, companyId),
          eq(aiAccountAgentBindings.autoOrder, true),
          eq(aiAccountAgentBindings.mode, "pool_account"),
        ))
        .for("update");
      if (bindings.length === 0) return { moves: [], deviceIds: [] };
      const accounts = await orderedAccounts(tx, companyId, now);
      if (accounts.length === 0) return { moves: [], deviceIds: [] };
      const agentRows = await tx.select({
        id: agents.id,
        companyId: agents.companyId,
        status: agents.status,
        adapterType: agents.adapterType,
        defaultEnvironmentId: agents.defaultEnvironmentId,
      }).from(agents).where(inArray(agents.id, bindings.map((binding) => binding.agentId)));
      const agentById = new Map(agentRows.map((row) => [row.id, row]));

      const primaryIndex = accounts.findIndex((entry) => entry.state === "usable");
      // A higher-priority account whose limit passed but that a run must test first (the probe rule).
      const probeIndex = accounts.findIndex((entry, index) =>
        (entry.state === "probe" || entry.state === "probing") && (primaryIndex === -1 || index < primaryIndex));
      const probeAccountId = probeIndex >= 0 ? accounts[probeIndex]!.accountId : null;

      // The agent that tests the probe account: one already bound there, else the automatic agent whose work has
      // waited longest. Without work, nobody moves there yet; the next check tries again.
      let probeAgentId: string | null = null;
      if (probeAccountId) {
        probeAgentId = bindings.find((binding) => binding.accountId === probeAccountId)?.agentId ?? null;
        if (!probeAgentId && accounts[probeIndex]!.state === "probe") {
          const pending = await tx.select({
            agentId: heartbeatRuns.agentId,
            first: sql<string>`min(${heartbeatRuns.createdAt})`,
          }).from(heartbeatRuns).where(and(
            eq(heartbeatRuns.companyId, companyId),
            inArray(heartbeatRuns.agentId, bindings.map((binding) => binding.agentId)),
            inArray(heartbeatRuns.status, [...PENDING_RUN_STATUSES]),
          )).groupBy(heartbeatRuns.agentId);
          pending.sort((a, b) => String(a.first).localeCompare(String(b.first)));
          probeAgentId = pending[0]?.agentId ?? null;
        }
      }

      // Where each agent should be, best first: the probe account for the probe agent, else the first usable
      // account; with none usable, the probe account (behind its probe); else stay.
      const preference = (agentId: string): string[] => {
        const usable = accounts.filter((entry) => entry.state === "usable").map((entry) => entry.accountId);
        if (agentId === probeAgentId && probeAccountId) return [probeAccountId, ...usable];
        if (usable.length > 0) return usable;
        return probeAccountId ? [probeAccountId] : [];
      };

      const moves: AutoOrderMove[] = [];
      const deviceIds: string[] = [];
      const accountRow = new Map(accounts.map((entry) => [entry.accountId, entry.account]));
      const inOrder = new Set(accounts.map((entry) => entry.accountId));
      for (const binding of bindings) {
        const agent = agentById.get(binding.agentId);
        if (!agent || agent.status === "terminated" || agent.adapterType !== POOL_ACCOUNT_ADAPTER_TYPE) continue;
        let wanted = preference(binding.agentId);
        // Nothing can serve now: an agent outside the order still moves to its first account, so its wait is
        // on an account of the order and ends when the order frees up.
        if (wanted.length === 0) {
          if (binding.accountId && inOrder.has(binding.accountId)) continue;
          wanted = accounts.map((entry) => entry.accountId);
        }
        if (binding.accountId && wanted[0] === binding.accountId) continue;
        const placement = poolPlacementOf(agent);
        // As a manual binding does: a server or SSH device is created on first use.
        const candidates = await candidateDevicesForAgent(tx, placement);
        let target: string | null = null;
        for (const accountId of wanted) {
          if (accountId === binding.accountId) {
            target = accountId;
            break;
          }
          const account = accountRow.get(accountId);
          if (!account) continue;
          const check = await checkAccountBinding(tx, {
            agent: placement,
            account,
            newSelection: false,
            deploymentMode: deploymentMode(),
            now,
            candidates,
          });
          if (check.ok) {
            target = accountId;
            for (const device of check.devices) deviceIds.push(device.id);
            break;
          }
        }
        if (!target || target === binding.accountId) continue;
        await tx.update(aiAccountAgentBindings).set({
          accountId: target,
          updatedByUserId: null,
          updatedAt: touched(aiAccountAgentBindings.updatedAt, now),
        }).where(and(eq(aiAccountAgentBindings.agentId, binding.agentId), eq(aiAccountAgentBindings.autoOrder, true)));
        moves.push({
          companyId,
          agentId: binding.agentId,
          fromAccountId: binding.accountId,
          toAccountId: target,
          role: target === probeAccountId && binding.agentId === probeAgentId ? "probe" : "serve",
        });
      }
      return { moves, deviceIds };
    });
  }

  /**
   * Moves the automatic agents of the given companies (default: all with one) to the first account in their order
   * that can serve them. After commit: wakes the moved agents' waits, refreshes the device flags and logs each move.
   * Never throws; a company that fails is logged and skipped.
   */
  async function rebalance(input: AutoOrderRebalanceInput = {}): Promise<AutoOrderRebalanceOutcome> {
    const now = clock();
    const moves: AutoOrderMove[] = [];
    let deviceIds: string[] = [];
    let companyIds: string[] = [];
    try {
      companyIds = await companiesToRebalance(input);
    } catch (error) {
      logger.warn({ err: error }, "the automatic account order could not list its companies");
      return { moves };
    }
    for (const companyId of companyIds) {
      try {
        const result = await rebalanceCompany(companyId, now);
        moves.push(...result.moves);
        deviceIds = deviceIds.concat(result.deviceIds);
      } catch (error) {
        logger.warn({ err: error, companyId }, "the automatic account order could not check a company");
      }
    }
    if (moves.length === 0) return { moves };
    await wakeResourceWaits(db, { agentIds: moves.map((move) => move.agentId) }, { now }).catch((error) => {
      logger.warn({ err: error }, "failed to wake waits after an automatic account move");
    });
    if (deviceIds.length > 0) {
      await recheckDeviceLimits(db, { deviceIds: [...new Set(deviceIds)], now }).catch((error) => {
        logger.warn({ err: error }, "failed to refresh device limits after an automatic account move");
      });
    }
    const labels = new Map<string, string>();
    const accountIds = [...new Set(moves.flatMap((move) => [move.toAccountId, move.fromAccountId].filter((id): id is string => Boolean(id))))];
    if (accountIds.length > 0) {
      const rows = await db.select({ id: aiAccounts.id, label: aiAccounts.label }).from(aiAccounts).where(inArray(aiAccounts.id, accountIds));
      for (const row of rows) labels.set(row.id, row.label);
    }
    await Promise.all(moves.map((move) => logActivity(db, {
      companyId: move.companyId,
      actorType: "system",
      actorId: AI_ACCOUNT_AUTO_ORDER_ACTOR_ID,
      action: "ai_account.binding_updated",
      entityType: "agent",
      entityId: move.agentId,
      details: {
        mode: "pool_account",
        autoOrder: true,
        accountId: move.toAccountId,
        accountLabel: labels.get(move.toAccountId) ?? null,
        previousMode: "pool_account",
        previousAccountId: move.fromAccountId,
        previousAccountLabel: move.fromAccountId ? labels.get(move.fromAccountId) ?? null : null,
        role: move.role,
        reason: input.reason ?? "check",
      },
    }).catch((error) => logger.warn({ err: error, agentId: move.agentId }, "failed to log an automatic account move"))));
    logger.info({ moves: moves.length, reason: input.reason ?? "check" }, "automatic account order moved agents");
    return { moves };
  }

  /** The scheduler's periodic check (a reset that passed frees a higher-priority account), at most once a minute. */
  async function rebalanceIfDue(): Promise<AutoOrderRebalanceOutcome> {
    const now = clock().getTime();
    if (now - lastCheckAt < AUTO_ORDER_CHECK_INTERVAL_MS) return { moves: [] };
    lastCheckAt = now;
    return rebalance({ reason: "check" });
  }

  /** Whether the agent follows the automatic order. */
  async function isAutoOrdered(agentId: string): Promise<boolean> {
    const [row] = await db.select({ autoOrder: aiAccountAgentBindings.autoOrder }).from(aiAccountAgentBindings)
      .where(eq(aiAccountAgentBindings.agentId, agentId));
    return row?.autoOrder === true;
  }

  return { applyUsageCap, rebalance, rebalanceIfDue, isAutoOrdered };
}

export type AiAccountAutoOrder = ReturnType<typeof createAiAccountAutoOrder>;
