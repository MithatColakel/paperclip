/**
 * Fork (chat lane, plan §7.13, decision 28): which agents get a chat lane and
 * how many chat slots. Queue dispatch (`heartbeat/run-lanes.ts`) owns the lane
 * rule and the slot math; this policy only switches the lanes on.
 *
 * - Only in a company with rooms (an active `departments` row); a company
 *   without rooms keeps today's dispatch exactly. The company's answer (rooms
 *   and their lead agents, one read) is cached per company for `ttlMs` (30 s),
 *   so a dispatch pass costs no extra read.
 * - Never for a runner provider that holds one external turn (`openai_dot`,
 *   `grok_bot`, `muse`): such an agent runs one turn at a time.
 * - Chat slots: `runtimeConfig.heartbeat.maxConcurrentChatRuns` (set with the
 *   existing agent PATCH), floored and clamped to 0–2. When unset (or not a
 *   finite number) a coordinator gets 1 and every other agent 0. Coordinators
 *   are the agents with role `pm` and the lead agents of active rooms: their
 *   chat turns are short (they answer and hand work on). Another agent's
 *   person-started run (a chat turn, or a comment on a design or creative
 *   piece it holds, which is full revision work) still goes first in its queue
 *   but uses its normal slots only, so its peak of parallel runs stays at its
 *   limit (runner slices, Mac devices and designers sharing one checkout are
 *   sized for it). An operator may give such an agent a slot with the
 *   override, or take a coordinator's away with 0 (doc/departments.md,
 *   "Before the deploy").
 * - A read error switches the lanes off for that pass with one warning; the
 *   policy never throws, so dispatch never stops because of it.
 */
import { and, eq, isNull } from "drizzle-orm";
import { departments, type Db } from "@paperclipai/db";
import { logger } from "../../middleware/logger.js";
import { RUN_LANES_DISABLED, type RunLanePolicy } from "../heartbeat/run-lanes.js";

/** A coordinator's chat slots when the agent sets none. */
export const CHAT_LANE_COORDINATOR_DEFAULT_SLOTS = 1;
/** Any other agent's chat slots when the agent sets none. */
export const CHAT_LANE_DEFAULT_SLOTS = 0;
export const CHAT_LANE_MAX_SLOTS = 2;
export const CHAT_LANE_POLICY_TTL_MS = 30_000;

/** Runner providers with one external turn: the run queue runs them one at a time (heartbeat/queue.ts). */
const SINGLE_TURN_RUNNER_PROVIDERS = ["openai_dot", "grok_bot", "muse"];
/** Companies the cache keeps at most; expired answers are dropped first. */
const CACHE_LIMIT = 1000;

/** What the lane policy reads of an agent (queue dispatch passes the whole row). */
export type ChatLaneAgent = {
  id: string;
  companyId: string;
  role?: string | null;
  adapterType: string;
  adapterConfig: unknown;
  runtimeConfig: unknown;
};

/** What the lane policy reads of a company: whether it has rooms, and who leads them. */
export interface ChatLaneCompany {
  enabled: boolean;
  /** The lead agents of the company's active rooms. */
  leadAgentIds: ReadonlySet<string>;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** One read: whether the company has an active room, and the lead agents of its active rooms. */
export async function readChatLaneCompany(db: Db, companyId: string): Promise<ChatLaneCompany> {
  const rows = await db
    .select({ key: departments.key, companyId: departments.companyId, leadAgentId: departments.leadAgentId })
    .from(departments)
    .where(and(eq(departments.companyId, companyId), isNull(departments.archivedAt)));
  // Only a real department row counts (a generic test double row has no key), as in departmentService.isEnabled.
  const real = rows.filter((row) => typeof row?.key === "string" && row.companyId === companyId);
  return {
    enabled: real.length > 0,
    leadAgentIds: new Set(real.map((row) => row.leadAgentId).filter((id): id is string => typeof id === "string")),
  };
}

/** A coordinator: an agent with role `pm`, or the lead agent of an active room. */
export function isChatCoordinator(
  agent: { id: string; role?: string | null },
  company: Pick<ChatLaneCompany, "leadAgentIds">,
): boolean {
  return agent.role === "pm" || company.leadAgentIds.has(agent.id);
}

/**
 * The agent's chat slots: `heartbeat.maxConcurrentChatRuns` within 0–2; when
 * unset, 1 for a coordinator and 0 for any other agent.
 */
export function chatLaneSlotsFor(agent: { runtimeConfig: unknown }, coordinator: boolean): number {
  const raw = record(record(agent.runtimeConfig).heartbeat).maxConcurrentChatRuns;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return coordinator ? CHAT_LANE_COORDINATOR_DEFAULT_SLOTS : CHAT_LANE_DEFAULT_SLOTS;
  }
  return Math.max(0, Math.min(CHAT_LANE_MAX_SLOTS, Math.floor(raw)));
}

/** False for a runner provider that holds one external turn. */
export function chatLaneSupported(agent: { adapterType: string; adapterConfig: unknown }): boolean {
  return !(
    agent.adapterType === "paperclip_runner"
    && SINGLE_TURN_RUNNER_PROVIDERS.includes(String(record(agent.adapterConfig).provider))
  );
}

/**
 * The one lane rule for an agent, given its company's rooms. Queue dispatch
 * (through {@link chatLanePolicyResolver}) and the Agent work page
 * (`agent-work.ts`) both use it, so the page shows the lanes dispatch applies.
 */
export function effectiveChatLanePolicy(
  agent: Omit<ChatLaneAgent, "companyId">,
  company: ChatLaneCompany,
): RunLanePolicy {
  if (!company.enabled || !chatLaneSupported(agent)) return RUN_LANES_DISABLED;
  return { enabled: true, chatSlots: chatLaneSlotsFor(agent, isChatCoordinator(agent, company)) };
}

/** The lane policy queue dispatch asks for on every pass (heartbeat.ts wires it). */
export function chatLanePolicyResolver(
  db: Db,
  options: { ttlMs?: number } = {},
): (agent: ChatLaneAgent) => Promise<RunLanePolicy> {
  const ttlMs = Math.max(0, options.ttlMs ?? CHAT_LANE_POLICY_TTL_MS);
  const cache = new Map<string, { expiresAt: number; company: Promise<ChatLaneCompany> }>();

  function companyState(companyId: string): Promise<ChatLaneCompany> {
    const now = Date.now();
    const hit = cache.get(companyId);
    if (hit && hit.expiresAt > now) return hit.company;
    if (cache.size >= CACHE_LIMIT) {
      for (const [key, entry] of cache) if (entry.expiresAt <= now) cache.delete(key);
      if (cache.size >= CACHE_LIMIT) cache.clear();
    }
    const entry = { expiresAt: now + ttlMs, company: readChatLaneCompany(db, companyId) };
    cache.set(companyId, entry);
    // A failed read is not kept: the next pass asks again.
    entry.company.catch(() => {
      if (cache.get(companyId) === entry) cache.delete(companyId);
    });
    return entry.company;
  }

  return async (agent) => {
    // An agent that gets no lane even with rooms needs no read.
    if (!chatLaneSupported(agent)) return RUN_LANES_DISABLED;
    let company: ChatLaneCompany;
    try {
      company = await companyState(agent.companyId);
    } catch (err) {
      logger.warn(
        { err: err instanceof Error ? err.name : "unknown", companyId: agent.companyId },
        "could not read whether the company has rooms; the chat lane is off for this dispatch",
      );
      return RUN_LANES_DISABLED;
    }
    return effectiveChatLanePolicy(agent, company);
  };
}
