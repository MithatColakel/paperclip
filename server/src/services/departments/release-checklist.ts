/**
 * Fork: one checklist step of a release or campaign at a time. The checklist
 * is stored as one JSON list, so saving the whole list let a person and an
 * agent ticking different steps at the same moment overwrite each other. This
 * changes a single step under a row lock instead.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { roadmapItems } from "@paperclipai/db";
import { normalizeChecklistOwner, type SetRoadmapChecklistStep } from "@paperclipai/shared";
import { releaseNoteError } from "./release-notes.js";

type RoadmapRow = typeof roadmapItems.$inferSelect;

/**
 * The checklist with one step set: a step ticked now records when; a step that
 * was already done keeps its time; an unticked step clears it. Old Turkish
 * owner names become role keys on the way (every step, so a list is migrated
 * the first time anyone ticks it).
 */
export function withChecklistStep(
  checklist: unknown,
  key: string,
  input: SetRoadmapChecklistStep,
  now: Date,
): { checklist: Array<Record<string, unknown>>; step: Record<string, unknown>; previousDone: boolean } | null {
  const list = Array.isArray(checklist)
    ? checklist.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
    : [];
  const index = list.findIndex((entry) => entry.key === key);
  if (index === -1) return null;
  const previous = list[index]!;
  const previousDone = previous.done === true;
  const keptTime = previousDone && typeof previous.doneAt === "string" && !Number.isNaN(Date.parse(previous.doneAt))
    ? new Date(previous.doneAt).toISOString()
    : null;
  const step: Record<string, unknown> = {
    ...previous,
    done: input.done,
    doneAt: input.done ? keptTime ?? now.toISOString() : null,
    owner: normalizeChecklistOwner(typeof previous.owner === "string" ? previous.owner : null),
  };
  if (input.note !== undefined) step.note = input.note && input.note.trim() ? input.note.trim() : null;
  const withRoleOwners = (entry: Record<string, unknown>) =>
    typeof entry.owner === "string" ? { ...entry, owner: normalizeChecklistOwner(entry.owner) } : entry;
  return {
    checklist: list.map((entry, position) => (position === index ? step : withRoleOwners(entry))),
    step,
    previousDone,
  };
}

export function releaseChecklistService(db: Db) {
  return {
    async setStep(item: RoadmapRow, key: string, input: SetRoadmapChecklistStep, now: Date = new Date()) {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(roadmapItems).where(eq(roadmapItems.id, item.id)).for("update");
        const next = row ? withChecklistStep(row.checklist, key, input, now) : null;
        if (!row || !next) {
          throw releaseNoteError(404, "checklist_step_not_found", "Bu adım hazırlık listesinde yok.", { key: key.slice(0, 60) });
        }
        const [updated] = await tx
          .update(roadmapItems)
          .set({ checklist: next.checklist, updatedAt: now })
          .where(eq(roadmapItems.id, row.id))
          .returning();
        return { row: updated!, step: next.step, previousDone: next.previousDone };
      });
    },
  };
}
