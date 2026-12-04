/**
 * Fork (Talepler, 2026-12-04): the request board's 15-minute check (wired in
 * `src/index.ts` beside the decision escalation timer).
 * - A request still in "Yeni" an hour after its last change, with no run on it,
 *   wakes its intake agent again (at most once a day).
 * - A request whose open tasks did not move for 48 hours is marked "Takıldı";
 *   the mark goes when they move again.
 * - A finished request waiting for "Tamam" starts its clock; after the board's
 *   days (3 by default) it closes by itself with a note.
 * Plan: doc/plans/2026-12-04-talepler.md §2.7–2.8.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import { agents, heartbeatRuns, requestCards } from "@paperclipai/db";
import {
  REQUEST_AUTO_CLOSE_DAYS_DEFAULT,
  REQUEST_NEW_NUDGE_MINUTES,
  REQUEST_NUDGE_INTERVAL_HOURS,
  REQUEST_STALL_HOURS,
} from "@paperclipai/shared";
import { logActivity } from "../activity-log.js";
import { queueIssueAssignmentWakeup, type IssueAssignmentWakeupDeps } from "../issue-assignment-wakeup.js";
import { issueService } from "../issues.js";
import { requestService } from "./requests.js";

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const SWEEP_ACTOR = "request_sweep";

export interface RequestSweepResult {
  nudged: number;
  stalled: number;
  unstalled: number;
  autoClosed: number;
}

function time(value: Date | string | null | undefined): number {
  if (!value) return 0;
  return (value instanceof Date ? value : new Date(value)).getTime();
}

export function requestSweepService(db: Db, deps: { heartbeat?: IssueAssignmentWakeupDeps; now?: () => Date } = {}) {
  const requests = requestService(db, deps);
  const issuesSvc = issueService(db);
  const now = deps.now ?? (() => new Date());

  async function log(companyId: string, action: string, issueId: string, details: Record<string, unknown>) {
    await logActivity(db, { companyId, actorType: "system", actorId: SWEEP_ACTOR, action, entityType: "issue", entityId: issueId, details });
  }

  return {
    async sweep(): Promise<RequestSweepResult> {
      const result: RequestSweepResult = { nudged: 0, stalled: 0, unstalled: 0, autoClosed: 0 };
      const open = await requests.openRequestsForSweep();
      if (open.length === 0) return result;
      const at = now();
      const byCompany = new Map<string, typeof open>();
      for (const row of open) byCompany.set(row.companyId, [...(byCompany.get(row.companyId) ?? []), row]);

      const busy = new Set(
        (await db
          .select({ issueId: heartbeatRuns.issueId })
          .from(heartbeatRuns)
          .where(and(
            inArray(heartbeatRuns.issueId, open.map((row) => row.id)),
            inArray(heartbeatRuns.status, ["queued", "running"]),
          )))
          .map((row) => row.issueId)
          .filter((id): id is string => typeof id === "string"),
      );

      for (const [companyId, rows] of byCompany) {
        const facts = await requests.loadFacts(companyId, rows, sql<boolean>`true`, null);
        const autoCloseDays = facts.board?.autoCloseDays ?? REQUEST_AUTO_CLOSE_DAYS_DEFAULT;
        const intakeId = facts.board?.intakeAgentId ?? null;
        const [intake] = intakeId
          ? await db.select({ id: agents.id, status: agents.status }).from(agents).where(eq(agents.id, intakeId))
          : [];

        for (const row of rows) {
          const column = requests.columnOf(row, facts);
          const card = row.card;
          const patch: Partial<typeof requestCards.$inferInsert> = {};

          if (column !== "review" && card.reviewStartedAt) patch.reviewStartedAt = null;

          if (column === "new" && intake && !["paused", "terminated", "pending_approval"].includes(intake.status)) {
            const quietFor = at.getTime() - time(row.updatedAt);
            const lastNudge = time(card.nudgedAt);
            if (
              quietFor >= REQUEST_NEW_NUDGE_MINUTES * MINUTE_MS
              && !busy.has(row.id)
              && at.getTime() - lastNudge >= REQUEST_NUDGE_INTERVAL_HOURS * HOUR_MS
              && row.assigneeAgentId === intake.id
            ) {
              patch.nudgedAt = at;
              if (deps.heartbeat) {
                void queueIssueAssignmentWakeup({
                  heartbeat: deps.heartbeat,
                  issue: { id: row.id, assigneeAgentId: intake.id, status: row.status },
                  reason: "issue_assigned",
                  mutation: "request_nudge",
                  contextSource: "request.sweep",
                  requestedByActorType: "system",
                  requestedByActorId: SWEEP_ACTOR,
                });
              }
              await log(companyId, "request.nudged", row.id, { identifier: row.identifier, agentId: intake.id });
              result.nudged += 1;
            }
          }

          if (column === "working") {
            const kids = facts.children.get(row.id) ?? [];
            const lastMove = Math.max(time(row.updatedAt), ...kids.map((child) => time(child.updatedAt)));
            const stuck = at.getTime() - lastMove >= REQUEST_STALL_HOURS * HOUR_MS;
            if (stuck && !card.stalledAt) {
              patch.stalledAt = at;
              await log(companyId, "request.stalled", row.id, { identifier: row.identifier, quietHours: Math.floor((at.getTime() - lastMove) / HOUR_MS) });
              result.stalled += 1;
            } else if (!stuck && card.stalledAt) {
              patch.stalledAt = null;
              result.unstalled += 1;
            }
          } else if (card.stalledAt) {
            patch.stalledAt = null;
            result.unstalled += 1;
          }

          if (column === "review") {
            const startedAt = card.reviewStartedAt ? time(card.reviewStartedAt) : null;
            if (startedAt === null) {
              patch.reviewStartedAt = at;
            } else if (at.getTime() - startedAt >= autoCloseDays * DAY_MS) {
              await issuesSvc.addComment(
                row.id,
                `${autoCloseDays} gün içinde "Tamam" ya da "Eksik var" cevabı gelmediği için talep kendiliğinden kapandı. Bir şey eksikse talebi yeniden açabilirsiniz.`,
                {},
                { authorType: "system" },
              );
              await issuesSvc.update(row.id, { status: "done", companyGuard: companyId } as never);
              patch.closedReason = "auto_closed";
              await log(companyId, "request.auto_closed", row.id, { identifier: row.identifier, autoCloseDays });
              result.autoClosed += 1;
            }
          }

          if (Object.keys(patch).length > 0) {
            await db.update(requestCards).set({ ...patch, updatedAt: at }).where(eq(requestCards.id, card.id));
          }
        }
      }
      return result;
    },
  };
}
