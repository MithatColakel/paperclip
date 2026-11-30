/**
 * Fork (agent chat answer-first), owner 2026-11-30: "Çok basit sorularda bile aşırı komplike düşünüp çalışmaya
 * başlıyor." In Paperclip's own Agent Chat a question gets a short answer, and work starts only when the person asks
 * for it (or approves a proposal). Three parts:
 *
 * - the wake prompt's "Agent chat answer-first contract" (packages/adapter-utils `renderPaperclipWakePromptBody`,
 *   for `conversationMode` wakes that are not external chats);
 * - `AGENT_CHAT_ANSWER_FIRST_PREAMBLE`, put before upstream's chat directive in the task context, so that directive
 *   (plans, hand-offs, projects, approvals) applies only when the person asks for planning or work;
 * - `withAgentChatTurnLimits`: caps for a chat turn of a Claude agent (turns, time, reasoning effort), safety nets
 *   that never raise what the agent already has. Per agent: `runtimeConfig.heartbeat.chatTurn` `{ enabled?,
 *   maxTurnsPerRun?, timeoutSec?, effort? }`; a chat's own adapter overrides win over both.
 */

export const AGENT_CHAT_ANSWER_FIRST_PREAMBLE =
  "Answer first (company owner's rule): a question or a remark in this chat gets a direct, brief answer. " +
  "Do not plan, open or change tasks, edit files or start work to answer it. The directive below applies when the " +
  "person asks for planning or for work, or approves a proposal you made.";

/** Default caps of a chat turn: generous enough for any answer, short enough that a chat never turns into a work run. */
export const AGENT_CHAT_TURN_CAPS = { maxTurnsPerRun: 60, timeoutSec: 900, effort: "medium" } as const;

/** Reasoning efforts of the Claude CLI, lowest first. */
const EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"] as const;

/** Adapter types that read `maxTurnsPerRun`, `timeoutSec` and `effort` (the Claude CLI). */
const CHAT_TURN_LIMIT_ADAPTERS = new Set(["claude_local"]);

/** A task's assignee overrides (`parseIssueAssigneeAdapterOverrides` in execution-workspace-policy.ts). */
export interface AgentChatTurnOverrides {
  adapterConfig: Record<string, unknown> | null;
  useProjectWorkspace: boolean | null;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

/** The lower of two positive caps, where a missing or 0 value means "no cap". */
function lowerCap(current: unknown, cap: number): number {
  const value = positiveInteger(current);
  return value === null ? cap : Math.min(value, cap);
}

function effortRank(value: unknown): number {
  return typeof value === "string" ? (EFFORT_ORDER as readonly string[]).indexOf(value) : -1;
}

/**
 * The adapter overrides of a chat turn: the chat's own overrides, plus the turn, time and effort caps for keys the
 * chat does not set itself. Returns `overrides` unchanged when the run is not a chat turn, the adapter does not read
 * these keys, the run falls back to another engine, or the agent switched the caps off.
 */
export function withAgentChatTurnLimits(
  overrides: AgentChatTurnOverrides | null,
  input: {
    conversation: boolean;
    adapterType: string | null | undefined;
    /** The agent's own adapter config (`agents.adapter_config`). */
    agentAdapterConfig: Record<string, unknown>;
    /** `agents.runtime_config.heartbeat.chatTurn`. */
    chatTurnConfig: unknown;
    /** A Codex fallback run reads no Claude-only keys. */
    engineFallback?: boolean;
  },
): AgentChatTurnOverrides | null {
  if (!input.conversation || input.engineFallback || !CHAT_TURN_LIMIT_ADAPTERS.has(input.adapterType ?? "")) return overrides;
  const tuning = record(input.chatTurnConfig);
  if (tuning.enabled === false) return overrides;

  const maxTurnsCap = positiveInteger(tuning.maxTurnsPerRun) ?? AGENT_CHAT_TURN_CAPS.maxTurnsPerRun;
  const timeoutCap = positiveInteger(tuning.timeoutSec) ?? AGENT_CHAT_TURN_CAPS.timeoutSec;
  const effortCap = effortRank(tuning.effort) >= 0 ? (tuning.effort as string) : AGENT_CHAT_TURN_CAPS.effort;

  const own = record(overrides?.adapterConfig);
  const agent = input.agentAdapterConfig;
  const caps: Record<string, unknown> = {
    maxTurnsPerRun: lowerCap(agent.maxTurnsPerRun, maxTurnsCap),
    timeoutSec: lowerCap(agent.timeoutSec, timeoutCap),
  };
  // Only lower the effort: an agent already below the cap keeps its own (an empty effort is the CLI's default, high).
  const agentEffort = effortRank(agent.effort);
  if (agentEffort < 0 || agentEffort > effortRank(effortCap)) caps.effort = effortCap;

  const adapterConfig = { ...caps, ...own };
  return { useProjectWorkspace: overrides?.useProjectWorkspace ?? null, adapterConfig };
}
