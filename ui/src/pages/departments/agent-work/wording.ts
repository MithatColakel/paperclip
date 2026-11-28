/**
 * Plain words for the agent work page (fork, UX fixes of 2026-11-27 §C):
 * each agent's one-line state, why a queued run woke, and what a blocked task
 * waits for. Pure functions over the server's response; the page passes the
 * translator, the language and the clock in.
 */
import {
  AGENT_WORK_BLOCKED_KINDS,
  type AgentWorkAgent,
  type AgentWorkBlockedKind,
  type AgentWorkBlockedTask,
  type AgentWorkBlocker,
  type AgentWorkIssueRef,
  type AgentWorkWake,
  type AgentWorkWakeCode,
} from "@paperclipai/shared";
import { formatDayTime, type Translate } from "./time";
import { taskStatusLabel } from "../../../components/departments/task-status";

/** Copy keys of the wake codes; codes with a `named` form take the person's or agent's name. */
const WAKE_COPY: Record<AgentWorkWakeCode, { plain: string; named?: string }> = {
  blockers_resolved: { plain: "agentWork.wake.blockersResolvedHidden" },
  assigned: { plain: "agentWork.wake.assigned" },
  commented: { plain: "agentWork.wake.commentedSomeone", named: "agentWork.wake.commented" },
  chat_message: { plain: "agentWork.wake.chatMessageSomeone", named: "agentWork.wake.chatMessage" },
  mentioned: { plain: "agentWork.wake.mentionedSomeone", named: "agentWork.wake.mentioned" },
  decision_answered: { plain: "agentWork.wake.decisionAnsweredSomeone", named: "agentWork.wake.decisionAnswered" },
  children_completed: { plain: "agentWork.wake.childrenCompleted" },
  review_requested: { plain: "agentWork.wake.reviewRequested" },
  approval_requested: { plain: "agentWork.wake.approvalRequested" },
  changes_requested: { plain: "agentWork.wake.changesRequested" },
  approval_approved: { plain: "agentWork.wake.approvalApproved" },
  reopened: { plain: "agentWork.wake.reopenedSomeone", named: "agentWork.wake.reopened" },
  status_changed: { plain: "agentWork.wake.statusChanged" },
  unblock_requested: { plain: "agentWork.wake.unblockRequested" },
  retry: { plain: "agentWork.wake.retry" },
  continuation: { plain: "agentWork.wake.continuation" },
  limit_reset: { plain: "agentWork.wake.limitReset" },
  monitor: { plain: "agentWork.wake.monitor" },
  recovery: { plain: "agentWork.wake.recovery" },
  timer: { plain: "agentWork.wake.timer" },
  manual: { plain: "agentWork.wake.manual" },
  other: { plain: "agentWork.wake.other" },
};

/** The task as people name it: its identifier, else its title. */
export function taskName(issue: Pick<AgentWorkIssueRef, "identifier" | "title">): string {
  return issue.identifier ?? issue.title;
}

/**
 * Why the agent woke for a run (§C2): "TST-12 bitti, devam ediyor", "Yeni
 * görev atandı", "Ayşe yorum yazdı". An unknown code reads as a new run request.
 */
export function wakeText(wake: AgentWorkWake | null | undefined, t: Translate): string {
  const copy = (wake && WAKE_COPY[wake.code]) ?? WAKE_COPY.other;
  if (wake?.code === "blockers_resolved" && wake.issue) {
    const key = wake.issueStatus === "cancelled" ? "agentWork.wake.blockersCancelled" : "agentWork.wake.blockersResolved";
    return t(key, { task: taskName(wake.issue) });
  }
  const name = wake?.actor?.name?.trim();
  if (copy.named && name) return t(copy.named, { name });
  return t(copy.plain);
}

/** A task status in the fork's shared words ("Yapılıyor", see task-status.ts). */
export function taskStatusText(status: string, t: Translate): string {
  return taskStatusLabel(status, t);
}

/** "TST-12 · Backend Engineer · yapılıyor": a blocker, who holds it and its status. */
export function blockerText(blocker: AgentWorkBlocker, t: Translate): string {
  const status = taskStatusText(blocker.status, t);
  const holder = blocker.holder?.name?.trim();
  return holder
    ? t("agentWork.blocked.blocker", { task: taskName(blocker), holder, status })
    : t("agentWork.blocked.blockerNoHolder", { task: taskName(blocker), status });
}

/** A limit's opening time has passed: it stays shut until a retry clears it. */
export function limitTimePassed(resumeAt: string, now: number): boolean {
  const opens = Date.parse(resumeAt);
  return Number.isFinite(opens) && opens <= now;
}

/**
 * When a usage limit opens: "Açılış: 09:00"; once that time has passed, that
 * it waits for a retry; "Açılış saati belli değil" when nobody knows.
 */
export function limitOpensText(resumeAt: string | null | undefined, t: Translate, language: string, now: number): string {
  if (!resumeAt) return t("agentWork.limit.unknown");
  const time = formatDayTime(resumeAt, language, now);
  return limitTimePassed(resumeAt, now) ? t("agentWork.limit.resumesPassed", { time }) : t("agentWork.limit.resumes", { time });
}

/** The first line of a blocked task: what it waits for (§C3). */
export function blockedReasonText(
  item: Pick<AgentWorkBlockedTask, "kind" | "person" | "untilAt" | "release" | "resumeAt" | "queuePosition">,
  t: Translate,
  language: string,
  now: number,
): string {
  switch (item.kind) {
    case "release":
      return item.release ? t("agentWork.blocked.reason.release", { release: item.release.label }) : t("agentWork.blocked.reason.task");
    case "person":
      return item.person ? t("agentWork.blocked.reason.person", { name: item.person }) : t("agentWork.blocked.reason.personUnknown");
    case "date":
      return item.untilAt
        ? t("agentWork.blocked.reason.date", { date: formatDayTime(item.untilAt, language, now) })
        : t("agentWork.blocked.reason.other");
    case "limit": {
      if (!item.resumeAt) return t("agentWork.blocked.reason.limitUnknown");
      const time = formatDayTime(item.resumeAt, language, now);
      return limitTimePassed(item.resumeAt, now)
        ? t("agentWork.blocked.reason.limitPassed", { time })
        : t("agentWork.blocked.reason.limit", { time });
    }
    case "unblocked": {
      // Its blockers finished: it waits for the agent's turn, and its queued run's place when it has one.
      const reason = t("agentWork.blocked.reason.unblocked");
      return item.queuePosition
        ? `${reason} · ${t("agentWork.queueRuns.position", { position: item.queuePosition })}`
        : reason;
    }
    case "task":
    case "decision":
    case "device":
    case "other":
    case "missing":
      return t(`agentWork.blocked.reason.${item.kind}`);
    default:
      return t("agentWork.blocked.reason.other");
  }
}

/** "Başka işi bekleyen: 34 · Nedeni yazılmamış: 17": the kinds with a count, in a fixed order. */
export function blockedKindCounts(
  byKind: Partial<Record<AgentWorkBlockedKind, number>>,
): Array<{ kind: AgentWorkBlockedKind; count: number }> {
  return AGENT_WORK_BLOCKED_KINDS.flatMap((kind) => {
    const count = byKind[kind] ?? 0;
    return count > 0 ? [{ kind, count }] : [];
  });
}

/** Statuses of an agent that cannot start a run, worded on its state line. */
const AGENT_STATUS_LINE: Record<string, string> = {
  paused: "agentWork.state.line.paused",
  error: "agentWork.state.line.error",
  pending_approval: "agentWork.state.line.pendingApproval",
};

/**
 * The agent's one-line state (§C1) after its state word: "2 çalışma sürüyor ·
 * 5 çalışma sırada", "Limit dolu · Açılış: 09:00", "Son çalışma: 14:20".
 */
export function stateLine(
  agent: Pick<
    AgentWorkAgent,
    "state" | "stateReason" | "status" | "activeRuns" | "queued" | "waiting" | "blocked" | "limitWait" | "lastRunAt"
  >,
  t: Translate,
  language: string,
  now: number,
): string {
  const running = agent.activeRuns.filter((run) => run.status === "running").length;
  const queuedRuns = agent.activeRuns.length - running;
  switch (agent.stateReason) {
    case "running": {
      const parts = [t("agentWork.state.line.running", { count: running })];
      if (queuedRuns > 0) parts.push(t("agentWork.state.line.queuedRuns", { count: queuedRuns }));
      return parts.join(" · ");
    }
    case "limit": {
      const credit = agent.limitWait?.reason === "credit_balance";
      const resumeAt = agent.limitWait?.resumeAt;
      if (!resumeAt) return t(credit ? "agentWork.state.line.creditUnknown" : "agentWork.state.line.limitUnknown");
      const time = formatDayTime(resumeAt, language, now);
      // Once the opening time has passed, the limit stays until a retry clears it: say so, not an old time.
      if (limitTimePassed(resumeAt, now)) {
        return t(credit ? "agentWork.state.line.creditPassed" : "agentWork.state.line.limitPassed", { time });
      }
      return t(credit ? "agentWork.state.line.credit" : "agentWork.state.line.limit", { time });
    }
    case "agent_status":
      return t(AGENT_STATUS_LINE[agent.status] ?? "agentWork.state.line.paused", { count: queuedRuns + agent.queued.count });
    case "queued_runs":
      return t("agentWork.state.line.queuedRuns", { count: queuedRuns });
    case "queued_tasks":
      return t("agentWork.state.line.queuedTasks", { count: agent.queued.count });
    case "decision":
      return t("agentWork.state.line.decision", { count: agent.waiting.length });
    case "blocked":
      return t("agentWork.state.line.blocked", { count: agent.blocked.count });
    default:
      return agent.lastRunAt
        ? t("agentWork.agents.lastRun", { time: formatDayTime(agent.lastRunAt, language, now) })
        : t("agentWork.agents.neverRan");
  }
}
