/**
 * Fork (automatic account order, 2026-12-02): reads Claude Code's `rate_limit_event` lines from a run's raw stdout
 * while the run prints them, so the pool account's provider reading (and with it the usage cap) is saved before the
 * run ends. Only complete lines that mention `rate_limit_event` are parsed; everything else costs one substring
 * check. Saves are spaced out and never overlap; the run's own end saves its last reading again. Never throws.
 */
import { foldClaudeRateLimitEvent } from "@paperclipai/adapter-claude-local/server";
import type { AdapterProviderRateLimit } from "@paperclipai/adapter-utils";
import { logger } from "../../middleware/logger.js";

/** At most one save per this interval; a newer reading waits for the next chunk after it. */
export const RATE_LIMIT_TAP_MIN_SAVE_INTERVAL_MS = 30_000;
/** A partial line longer than this is dropped (a usage line is short; huge tool output lines are not ours). */
export const RATE_LIMIT_TAP_MAX_CARRY_CHARS = 256 * 1024;

const MARKER = "rate_limit_event";

export interface ClaudeRateLimitTapOptions {
  save: (rateLimit: AdapterProviderRateLimit) => Promise<void>;
  now?: () => number;
  minSaveIntervalMs?: number;
}

export function createClaudeRateLimitTap(options: ClaudeRateLimitTapOptions) {
  const now = options.now ?? (() => Date.now());
  const minInterval = options.minSaveIntervalMs ?? RATE_LIMIT_TAP_MIN_SAVE_INTERVAL_MS;
  let carry = "";
  let reading: AdapterProviderRateLimit | null = null;
  let savedJson: string | null = null;
  let lastSaveAt = Number.NEGATIVE_INFINITY;
  let saving = false;

  function readLine(line: string): void {
    if (!line.includes(MARKER)) return;
    let event: unknown;
    try {
      event = JSON.parse(line.trim());
    } catch {
      return;
    }
    if (!event || typeof event !== "object" || Array.isArray(event)) return;
    const record = event as Record<string, unknown>;
    if (record.type !== MARKER) return;
    reading = foldClaudeRateLimitEvent(record, reading);
  }

  function maybeSave(): void {
    if (!reading || saving) return;
    const json = JSON.stringify(reading);
    if (json === savedJson) return;
    if (now() - lastSaveAt < minInterval) return;
    saving = true;
    lastSaveAt = now();
    const snapshot = reading;
    void options.save(snapshot)
      .then(() => {
        savedJson = json;
      })
      .catch((error: unknown) => {
        logger.warn({ err: error }, "failed to save a Claude usage reading during a run");
      })
      .finally(() => {
        saving = false;
      });
  }

  /** Feeds one raw stdout chunk. */
  function observe(chunk: string): void {
    try {
      if (!chunk) return;
      if (!carry && !chunk.includes(MARKER) && !chunk.includes("\n")) return;
      const text = carry + chunk;
      const lines = text.split("\n");
      carry = lines.pop() ?? "";
      if (carry.length > RATE_LIMIT_TAP_MAX_CARRY_CHARS) carry = "";
      for (const line of lines) readLine(line);
      maybeSave();
    } catch (error) {
      carry = "";
      logger.warn({ err: error }, "the Claude usage tap skipped a chunk");
    }
  }

  return {
    observe,
    /** The latest reading seen (tests). */
    current: (): AdapterProviderRateLimit | null => reading,
  };
}
