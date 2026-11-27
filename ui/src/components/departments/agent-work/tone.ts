import type { CSSProperties } from "react";

/** Meaning of a color on the agent work page, mapped to the shared status hues. */
export type WorkTone = "running" | "queued" | "long" | "waiting" | "review" | "done" | "limit" | "failed" | "idle";

const TONE_VAR: Record<WorkTone, string> = {
  running: "--status-agent-running",
  queued: "--status-agent-idle",
  long: "--status-task-todo",
  waiting: "--status-task-todo",
  review: "--status-task-in_review",
  done: "--status-task-done",
  limit: "--status-agent-paused",
  failed: "--status-agent-error",
  idle: "--status-agent-idle",
};

/**
 * Points the `.status-chip` / `.status-fill` helpers (index.css) at a status
 * hue: they derive the fill, text and border for light and dark mode from it.
 */
export function toneStyle(tone: WorkTone): CSSProperties {
  return { "--sc": `var(${TONE_VAR[tone]})` } as CSSProperties;
}

export function agentStatusTone(status: string): WorkTone {
  if (status === "running") return "running";
  if (status === "paused") return "limit";
  if (status === "error") return "failed";
  return "idle";
}
