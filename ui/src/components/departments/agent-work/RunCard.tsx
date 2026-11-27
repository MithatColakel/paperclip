import { ChevronRight } from "lucide-react";
import type { AgentWorkActiveRun } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { isChatLaneRun, issueHref, runHref, runSourceKey } from "../../../pages/departments/agent-work/model";
import {
  elapsedSince,
  formatDayTime,
  formatDuration,
  LONG_RUN_MS,
} from "../../../pages/departments/agent-work/time";
import { toneStyle } from "./tone";
import { useAgentWorkText } from "./useAgentWorkText";

interface RunCardProps {
  agentId: string;
  run: AgentWorkActiveRun;
  now: number;
}

/** One run of an agent: its task, since when, how long, and a link to the run log. */
export function RunCard({ agentId, run, now }: RunCardProps) {
  const { t, language } = useAgentWorkText();
  const queued = run.status === "queued";
  const since = run.startedAt ?? run.createdAt;
  const elapsed = elapsedSince(since, now);
  const long = !queued && elapsed >= LONG_RUN_MS;
  const kind = run.restricted ? t("agentWork.run.privateTask") : t(`agentWork.run.source.${runSourceKey(run.invocationSource)}`);
  const stateLabel = queued ? t("agentWork.run.waitingPlace") : t("agentWork.agents.status.running");

  return (
    <article
      className="flex min-w-0 flex-1 basis-44 flex-col gap-1 rounded-xl border border-border bg-card p-3"
      aria-label={run.issue ? `${run.issue.identifier ?? ""} ${run.issue.title}`.trim() : kind}
    >
      <div className="flex min-h-5 items-center justify-between gap-2">
        {run.issue ? (
          <Link
            to={issueHref(run.issue)}
            className="truncate font-mono text-xs text-muted-foreground underline-offset-4 hover:underline"
          >
            {run.issue.identifier ?? kind}
          </Link>
        ) : run.restricted ? (
          // The title says "private task" and the hint below explains it; nothing to repeat here.
          <span />
        ) : (
          <span className="truncate rounded-full bg-muted px-2 text-xs font-medium text-muted-foreground">
            {t("agentWork.run.noTask")}
          </span>
        )}
        <span
          className="status-fill size-2 shrink-0 rounded-full"
          style={toneStyle(queued ? "queued" : long ? "long" : "running")}
          title={stateLabel}
          aria-hidden="true"
        />
      </div>
      {run.issue ? (
        <Link
          to={issueHref(run.issue)}
          className="line-clamp-2 break-words text-sm font-semibold leading-snug text-foreground underline-offset-4 hover:underline"
        >
          {run.issue.title}
        </Link>
      ) : (
        <span className="break-words text-sm font-semibold leading-snug text-foreground">{kind}</span>
      )}
      {run.restricted ? <span className="text-xs text-muted-foreground">{t("agentWork.run.privateHint")}</span> : null}
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
        <span>
          {queued
            ? t("agentWork.run.queuedAt", { time: formatDayTime(since, language, now) })
            : t("agentWork.run.started", { time: formatDayTime(since, language, now) })}
        </span>
        <span aria-hidden="true">·</span>
        <span>{formatDuration(elapsed, t)}</span>
        {queued ? (
          <span className="status-chip rounded-full border px-2 font-medium" style={toneStyle("queued")}>
            {t("agentWork.run.waitingPlace")}
          </span>
        ) : null}
        {long ? (
          <span className="status-chip rounded-full border px-2 font-medium" style={toneStyle("long")}>
            {t("agentWork.run.long")}
          </span>
        ) : null}
        {/* Fork (chat lane, plan §7.13): a person waits for this run's answer. */}
        {isChatLaneRun(run) ? (
          <span
            className="status-chip rounded-full border px-2 font-medium"
            style={toneStyle("review")}
            title={t("agentWork.lane.badgeTitle")}
          >
            {t("agentWork.lane.badge")}
          </span>
        ) : null}
      </span>
      <Link
        to={runHref(agentId, run.id)}
        className="mt-1 inline-flex min-h-11 items-center gap-1 self-start pr-2 text-xs font-medium text-foreground underline-offset-4 hover:underline sm:min-h-6 sm:pr-0"
      >
        {t("agentWork.run.open")}
        <ChevronRight className="size-3" aria-hidden="true" />
      </Link>
    </article>
  );
}
