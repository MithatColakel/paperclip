import { useState } from "react";
import type { AgentWorkActiveRun, AgentWorkAgent } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { issueHref, runHref } from "../../../pages/departments/agent-work/model";
import { laneSlotUse, slotMeter } from "../../../pages/departments/agent-work/slots";
import { elapsedSince, formatDuration } from "../../../pages/departments/agent-work/time";
import { wakeText } from "../../../pages/departments/agent-work/wording";
import { ShowAllToggle } from "./ShowAllToggle";
import { toneStyle } from "./tone";
import { useAgentWorkText } from "./useAgentWorkText";

/** Queued runs listed before "show all". */
const PREVIEW = 5;

/** A queued run's line: its place, its task (or a private task), why the agent woke and how long it waits. */
function QueuedRunItem({ agentId, run, now }: { agentId: string; run: AgentWorkActiveRun; now: number }) {
  const { t } = useAgentWorkText();
  const reason = wakeText(run.wake, t);
  const waited = t("agentWork.queueRuns.waited", { duration: formatDuration(elapsedSince(run.createdAt, now), t) });
  const label = run.issue
    ? `${run.issue.identifier ? `${run.issue.identifier} ` : ""}${run.issue.title}`
    : run.restricted
      ? t("agentWork.run.privateTask")
      : t("agentWork.run.noTask");
  return (
    <li className="flex min-w-0 items-start gap-2 py-1.5">
      {run.queuePosition !== null ? (
        <span
          className="status-chip mt-0.5 shrink-0 rounded-full border px-1.5 text-xs font-semibold tabular-nums"
          style={toneStyle("review")}
        >
          {t("agentWork.queueRuns.position", { position: run.queuePosition })}
        </span>
      ) : null}
      <span className="flex min-w-0 flex-col gap-0.5">
        {/* The task opens the task; a run without a readable task opens the run. */}
        <Link
          to={run.issue ? issueHref(run.issue) : runHref(agentId, run.id)}
          className="min-w-0 truncate py-1 text-sm font-medium text-foreground underline-offset-4 hover:underline sm:py-0"
        >
          {label}
        </Link>
        <span className="text-xs leading-snug text-muted-foreground">
          {reason} · {waited}
          {run.lane === "chat" ? ` · ${t("agentWork.lane.badge")}` : ""}
        </span>
      </span>
    </li>
  );
}

/**
 * Fork (agent work UX §C2): the agent's queued runs in the order they start,
 * each with why the agent woke ("TST-90 bitti, devam ediyor") and its place
 * ("5. sırada"), under "Yerlerin hepsi dolu (2/2)" when every place is taken.
 */
export function QueuedRuns({ agent, now }: { agent: AgentWorkAgent; now: number }) {
  const { t } = useAgentWorkText();
  const [showAll, setShowAll] = useState(false);
  const queued = agent.activeRuns
    .filter((run) => run.status === "queued")
    .sort((a, b) => (a.queuePosition ?? Number.MAX_SAFE_INTEGER) - (b.queuePosition ?? Number.MAX_SAFE_INTEGER));
  if (queued.length === 0) return null;
  const lanes = laneSlotUse(agent);
  const meter = slotMeter(lanes.normalUsed, agent.maxConcurrentRuns);
  const shown = showAll ? queued : queued.slice(0, PREVIEW);
  const listId = `agent-work-queue-${agent.id}`;
  return (
    <section className="flex min-w-0 flex-col gap-1" aria-label={t("agentWork.queueRuns.listLabel")}>
      <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
        <span className="font-semibold text-foreground">{t("agentWork.queueRuns.title")}</span>
        <span>{t("agentWork.queueRuns.count", { count: queued.length })}</span>
        {meter.full ? <span>· {t("agentWork.queueRuns.full", { used: meter.used, max: meter.max })}</span> : null}
      </p>
      <ol id={listId} className="flex min-w-0 flex-col divide-y divide-border/60">
        {shown.map((run) => (
          <QueuedRunItem key={run.id} agentId={agent.id} run={run} now={now} />
        ))}
      </ol>
      {queued.length > PREVIEW ? (
        <ShowAllToggle expanded={showAll} total={queued.length} controls={listId} onToggle={() => setShowAll((open) => !open)} />
      ) : null}
    </section>
  );
}
