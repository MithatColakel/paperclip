/**
 * Fork (design fix, owner 2026-12-03): the server-owned keys of a design
 * piece's brief.
 *
 * A screen proposal's `brief.intent` (`fix` or `change`) decides which rules
 * apply to it (design-fix.ts): a fix may not be closed by an agent while it is
 * open. `brief.replacedBaseline` keeps the screen picture an approved fix
 * replaced in the screen's history and out of the delete routes. The brief
 * schema is passthrough, so a client could otherwise turn a fix into a change,
 * erase the history or point it at any attachment:
 *
 * - on create, `replacedBaseline` is dropped and `intent` is kept only when it
 *   is `fix` or `change`;
 * - on update, both keys keep the row's values (or stay absent), whatever the
 *   body says.
 */
import { designProposalIntentOf, type CreativeBrief, type DesignReplacedBaseline } from "@paperclipai/shared";

const SERVER_OWNED_KEYS = ["intent", "replacedBaseline"] as const;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

/** The brief a new piece is stored with: no `replacedBaseline`, and `intent` only when it is a known one. */
export function briefForCreate(brief: CreativeBrief | null | undefined): Record<string, unknown> {
  const next = asRecord(brief);
  delete next.replacedBaseline;
  const intent = designProposalIntentOf(next);
  if (intent) next.intent = intent;
  else delete next.intent;
  return next;
}

/** The brief a piece update stores: the body's, with the row's server-owned keys. */
export function briefForUpdate(current: unknown, brief: CreativeBrief | null | undefined): Record<string, unknown> {
  const stored = asRecord(current);
  const next = asRecord(brief);
  for (const key of SERVER_OWNED_KEYS) {
    if (stored[key] !== undefined) next[key] = stored[key];
    else delete next[key];
  }
  return next;
}

/** The screen picture an approved fix replaced, read from a piece's brief; null when there is none or it is malformed. */
export function replacedBaselineOf(brief: unknown): DesignReplacedBaseline | null {
  const value = asRecord(asRecord(brief).replacedBaseline);
  const attachmentId = typeof value.attachmentId === "string" && value.attachmentId.length > 0 ? value.attachmentId : null;
  const replacedAt = typeof value.replacedAt === "string" && !Number.isNaN(Date.parse(value.replacedAt)) ? value.replacedAt : null;
  if (!attachmentId || !replacedAt) return null;
  return {
    attachmentId,
    versionLabel: typeof value.versionLabel === "string" ? value.versionLabel : null,
    replacedAt,
  };
}
