import { describe, expect, it } from "vitest";
import {
  AGENT_CHAT_ANSWER_FIRST_PREAMBLE,
  AGENT_CHAT_TURN_CAPS,
  withAgentChatTurnLimits,
} from "../services/agent-chat-answer-first.js";

/**
 * Fork (agent chat answer-first), owner 2026-11-30: a chat turn of a Claude agent gets turn, time and effort caps that
 * never raise what the agent has; a chat's own overrides win; an agent can tune or switch the caps off.
 */

const chat = (agentAdapterConfig: Record<string, unknown>, extra: Partial<Parameters<typeof withAgentChatTurnLimits>[1]> = {}) => ({
  conversation: true,
  adapterType: "claude_local",
  agentAdapterConfig,
  chatTurnConfig: undefined,
  ...extra,
});

describe("chat turn caps", () => {
  it("caps a chat turn of an agent with no limits at 60 turns, 15 minutes and medium effort", () => {
    expect(AGENT_CHAT_TURN_CAPS).toEqual({ maxTurnsPerRun: 60, timeoutSec: 900, effort: "medium" });
    expect(withAgentChatTurnLimits(null, chat({ maxTurnsPerRun: 0, timeoutSec: 0, effort: "max" }))).toEqual({
      useProjectWorkspace: null,
      adapterConfig: { maxTurnsPerRun: 60, timeoutSec: 900, effort: "medium" },
    });
    // An empty effort is the CLI's default (high), so it is capped too.
    expect(withAgentChatTurnLimits(null, chat({}))?.adapterConfig).toEqual({ maxTurnsPerRun: 60, timeoutSec: 900, effort: "medium" });
  });

  it("never raises what the agent already has", () => {
    expect(withAgentChatTurnLimits(null, chat({ maxTurnsPerRun: 20, timeoutSec: 300, effort: "low" }))?.adapterConfig).toEqual({
      maxTurnsPerRun: 20,
      timeoutSec: 300,
    });
  });

  it("lets the chat's own overrides win and keeps its workspace choice", () => {
    const overrides = { useProjectWorkspace: true, adapterConfig: { effort: "high", model: "claude-sonnet-5-5" } };
    expect(withAgentChatTurnLimits(overrides, chat({ effort: "max" }))).toEqual({
      useProjectWorkspace: true,
      adapterConfig: { maxTurnsPerRun: 60, timeoutSec: 900, effort: "high", model: "claude-sonnet-5-5" },
    });
  });

  it("reads the agent's own tuning and can be switched off per agent", () => {
    expect(
      withAgentChatTurnLimits(null, chat({ effort: "max" }, { chatTurnConfig: { maxTurnsPerRun: 100, timeoutSec: 1800, effort: "high" } }))
        ?.adapterConfig,
    ).toEqual({ maxTurnsPerRun: 100, timeoutSec: 1800, effort: "high" });
    const overrides = { useProjectWorkspace: null, adapterConfig: { model: "x" } };
    expect(withAgentChatTurnLimits(overrides, chat({}, { chatTurnConfig: { enabled: false } }))).toBe(overrides);
    // Unknown tuning values fall back to the defaults.
    expect(
      withAgentChatTurnLimits(null, chat({}, { chatTurnConfig: { maxTurnsPerRun: -5, timeoutSec: "long", effort: "huge" } }))?.adapterConfig,
    ).toEqual({ maxTurnsPerRun: 60, timeoutSec: 900, effort: "medium" });
  });

  it("leaves task runs, other engines and engine fallbacks alone", () => {
    const overrides = { useProjectWorkspace: null, adapterConfig: { effort: "max" } };
    expect(withAgentChatTurnLimits(overrides, chat({}, { conversation: false }))).toBe(overrides);
    expect(withAgentChatTurnLimits(overrides, chat({}, { adapterType: "codex_local" }))).toBe(overrides);
    expect(withAgentChatTurnLimits(overrides, chat({}, { engineFallback: true }))).toBe(overrides);
    expect(withAgentChatTurnLimits(null, chat({}, { conversation: false }))).toBeNull();
  });
});

describe("answer-first preamble", () => {
  it("says a question gets an answer and the chat directive is for planning and work, with no date or clock", () => {
    expect(AGENT_CHAT_ANSWER_FIRST_PREAMBLE).toContain("a question or a remark in this chat gets a direct, brief answer");
    expect(AGENT_CHAT_ANSWER_FIRST_PREAMBLE).toContain("The directive below applies when the person asks for planning or for work");
    expect(AGENT_CHAT_ANSWER_FIRST_PREAMBLE).not.toMatch(/\b20\d\d-\d\d-\d\d\b|\d{1,2}:\d\d/);
  });
});
