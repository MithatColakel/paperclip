/**
 * Fork: the run brief every run of an agent gets, task runs and timer runs
 * alike. It has four parts, each left out when empty:
 * 1. the permission summary ("## Yetkilerin", plan §7.6, owner decision 14;
 *    `agent-integration-brief.ts`);
 * 2. the active standing rules of the agent's rooms ("## Odanın kalıcı
 *    kuralları", plan §5.3; `departments/room-rules-brief.ts`);
 * 3. the agent's knowledge ("## Hafızan", owner 2026-12-03; `agent-knowledge-brief.ts`);
 * 4. on a chat turn only (a person writes to the agent in Agent Chat), in a
 *    company with rooms: the chat rules ("## Sohbet kuralları", plan
 *    §7.12–§7.14; `departments/chat-brief.ts`).
 * An agent with none gets nothing. `GET /agents/:agentId/integrations/brief`
 * shows the text of a normal run, the first three parts ({@link agentRunBriefFor}).
 *
 * Each adapter family gets it through the carrier it reads on every turn:
 * - CLI adapters (claude, codex, gemini, cursor, opencode, …): the run's
 *   task-context section (`paperclipTaskMarkdown*`). Every attempt joins it
 *   into the prompt, on fresh and on resumed sessions. The brief stays out
 *   of the wake: a non-empty wake turns a resumed session into a "resume
 *   delta", which leaves out the agent's heartbeat prompt template (and, in
 *   codex, its instructions). Upstream carries other per-run server guidance
 *   the same way (live-call context, the instruction working-copy note).
 * - The native runner: the run's connection instructions in its context.
 * - The process adapter (instructions file) and the HTTP adapter (request
 *   body): the run context's connection instructions.
 *
 * Neither part carries a value or anything secret, and neither reads the
 * clock: the text stays the same from run to run until a permission or a rule
 * changes. A part that cannot be built is left out; a failure never stops the run.
 */
import { createHash } from "node:crypto";
import { normalizePaperclipWakePayload } from "@paperclipai/adapter-utils/server-utils";
import type { Db } from "@paperclipai/db";
import type { AgentIntegrationBriefResponse, ConnectionInstructionsSnapshot } from "@paperclipai/shared";
import { logger } from "../middleware/logger.js";
import { agentIntegrationService } from "./agent-integrations.js";
import { roomRulesBriefFor } from "./departments/room-rules-brief.js";
import { chatBriefFor } from "./departments/chat-brief.js";
import { agentKnowledgeBriefFor } from "./agent-knowledge-brief.js";

/** The task-context variants an adapter picks from (full or compact, assignment or not). */
const TASK_CONTEXT_KEYS = [
  "paperclipTaskMarkdown",
  "paperclipTaskMarkdownCompact",
  "paperclipTaskMarkdownAssignment",
  "paperclipTaskMarkdownAssignmentCompact",
] as const;

/** Where the brief went for a run; for tests and logs. */
export type RunBriefCarrier = "none" | "task_context" | "wake" | "runtime_context";

/** The parts of the run brief, each exactly as the run text holds it; null when empty. */
export interface AgentRunBriefParts {
  /** The permission summary; null when the agent holds no permission. */
  permissions: string | null;
  /** The active standing rules of the agent's rooms; null when there is none. */
  roomRules: string | null;
  /** Fork (agent knowledge, 2026-12-03): the agent's active knowledge entries; null (or left out) when none. */
  knowledge?: string | null;
  /** The chat rules: chat turns in a company with rooms only; null (or left out) otherwise. */
  chat?: string | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function snapshotOf(value: unknown): ConnectionInstructionsSnapshot | null {
  const record = asRecord(value);
  return typeof record.text === "string" && record.text.trim() ? { text: record.text, digest: String(record.digest ?? "") } : null;
}

/** The run text: the permission summary, the room rules, the knowledge, then the chat rules; null when all are empty. */
export function composeAgentRunBrief(parts: AgentRunBriefParts): string | null {
  const present = [parts.permissions, parts.roomRules, parts.knowledge, parts.chat].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  );
  return present.length > 0 ? present.join("\n\n") : null;
}

/**
 * `GET /agents/:agentId/integrations/brief`: the permission summary's response
 * with `text` set to exactly what every run of the agent gets. Errors surface
 * (an agent of another company is 404), unlike in a run.
 */
export async function agentRunBriefFor(db: Db, companyId: string, agentId: string): Promise<AgentIntegrationBriefResponse> {
  const permissions = await agentIntegrationService(db).briefFor(companyId, agentId);
  const roomRules = await roomRulesBriefFor(db, permissions.companyId, permissions.agentId);
  const knowledge = await agentKnowledgeBriefFor(db, permissions.companyId, permissions.agentId);
  // A normal run's text: the chat part goes to chat turns only.
  return {
    ...permissions,
    text: composeAgentRunBrief({ permissions: permissions.text, roomRules: roomRules.text, knowledge: knowledge.text, chat: null }),
  };
}

/** The run's text; a part that cannot be built is logged by its name only and left out. */
async function runBriefText(
  db: Db,
  run: { companyId: string; agentId: string; conversation?: boolean },
): Promise<string | null> {
  const leftOut = (part: "permissions" | "room_rules" | "knowledge" | "chat") => (error: unknown) => {
    logger.warn(
      { companyId: run.companyId, agentId: run.agentId, part, err: error instanceof Error ? error.name : "unknown" },
      "a part of the agent's run brief could not be prepared; the run continues without it",
    );
    return null;
  };
  const [permissions, roomRules, knowledge, chat] = await Promise.all([
    agentIntegrationService(db).briefTextForRun(run.companyId, run.agentId).catch(leftOut("permissions")),
    roomRulesBriefFor(db, run.companyId, run.agentId).then((brief) => brief.text).catch(leftOut("room_rules")),
    agentKnowledgeBriefFor(db, run.companyId, run.agentId).then((brief) => brief.text).catch(leftOut("knowledge")),
    run.conversation === true ? chatBriefFor(db, run.companyId, run.agentId).catch(leftOut("chat")) : Promise.resolve(null),
  ]);
  return composeAgentRunBrief({ permissions, roomRules, knowledge, chat });
}

/** The connection instructions with the brief after them (or the brief alone). */
export function withRunBrief(
  snapshot: ConnectionInstructionsSnapshot | null,
  brief: string,
): ConnectionInstructionsSnapshot {
  const text = snapshot?.text ? `${snapshot.text}\n\n${brief}` : brief;
  return { text, digest: createHash("sha256").update(text).digest("hex") };
}

/** Adds the brief to the prompt sections a CLI adapter builds; returns where it went. */
function addToPromptSections(context: Record<string, unknown>, brief: string): RunBriefCarrier {
  const present = TASK_CONTEXT_KEYS.filter((key) => {
    const value = context[key];
    return typeof value === "string" && value.trim().length > 0;
  });
  if (present.length > 0) {
    for (const key of present) context[key] = `${context[key] as string}\n\n${brief}`;
    return "task_context";
  }
  const wake = asRecord(context.paperclipWake);
  if (normalizePaperclipWakePayload(wake)?.issue) {
    // A task wake without a task brief (not expected): a task-context section would
    // hide the issue description this wake carries. The wake already has content, so
    // a resumed session treats it the same way with or without the brief.
    context.paperclipWake = { ...wake, connectionInstructions: withRunBrief(snapshotOf(wake.connectionInstructions), brief) };
    return "wake";
  }
  // A run without a task (a timer heartbeat, "Run now"): the brief is its task context.
  // The compact variant too, which a resumed session reads, so a later per-run note
  // appended to it cannot stand in for the brief.
  context.paperclipTaskMarkdown = brief;
  context.paperclipTaskMarkdownCompact = brief;
  return "task_context";
}

/**
 * Adds the agent's run brief to the run being prepared. Call it after the
 * upstream connection instructions are delivered; it returns the runtime
 * configuration to use from then on. `conversation` marks a chat turn, the
 * only kind of run that gets the chat part.
 */
export async function deliverAgentRunBrief(
  db: Db,
  run: { companyId: string; agentId: string; native: boolean; conversation?: boolean },
  delivery: { context: Record<string, unknown>; runtimeConfig: Record<string, unknown> },
): Promise<{ runtimeConfig: Record<string, unknown>; carrier: RunBriefCarrier }> {
  const brief = await runBriefText(db, run);
  if (!brief) return { runtimeConfig: delivery.runtimeConfig, carrier: "none" };
  const { context } = delivery;
  const instructions = withRunBrief(snapshotOf(context.connectionInstructions), brief);
  // The process adapter's instructions file and the HTTP adapter's request body.
  context.connectionInstructions = instructions;
  // The native runner's context; the same snapshot for every adapter, as upstream keeps it.
  const runtimeConfig = { ...delivery.runtimeConfig, paperclipConnectionInstructions: instructions };
  if (run.native) return { runtimeConfig, carrier: "runtime_context" };
  return { runtimeConfig, carrier: addToPromptSections(context, brief) };
}
