import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import type { Issue } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { issuesApi } from "../../../api/issues";
import type { LiveRunForIssue } from "../../../api/heartbeats";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { formatDeadline } from "../../../components/departments/DecisionCenterCard";
import { RoomChip } from "../../../components/departments/RoomChip";
import { AgentBadge } from "../../../components/departments/rooms/RoomVisuals";
import { SectionError } from "../../../components/departments/rooms/SectionError";
import {
  agentHref,
  formatElapsed,
  minutesSince,
  orderLiveRuns,
} from "../../../components/departments/rooms/room-helpers";

const SHOWN_RUNS = 12;

export interface AgentRoomRef {
  key: string;
  name: string;
  color: string | null;
}

interface RunningNowProps {
  runs: LiveRunForIssue[] | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  roomOfAgent: (agentId: string) => AgentRoomRef | null;
  urlKeyOf: (agentId: string) => string | null;
  now: Date;
}

/** "Şu an çalışanlar": every live run with its agent, task, room and start time. */
export function RunningNow({ runs, isLoading, error, onRetry, roomOfAgent, urlKeyOf, now }: RunningNowProps) {
  const { t, i18n } = useForkTranslation();
  const ordered = useMemo(() => orderLiveRuns(runs ?? []), [runs]);
  const shown = useMemo(() => ordered.slice(0, SHOWN_RUNS), [ordered]);
  const runningCount = ordered.filter((run) => run.status === "running").length;
  const queuedCount = ordered.length - runningCount;
  const issueIds = useMemo(
    () => Array.from(new Set(shown.map((run) => run.issueId).filter((id): id is string => Boolean(id)))),
    [shown],
  );
  const issueQueries = useQueries({
    queries: issueIds.map((issueId) => ({
      queryKey: queryKeys.issues.detail(issueId),
      queryFn: () => issuesApi.get(issueId),
      staleTime: 30_000,
      retry: false,
    })),
  });
  const issueState = new Map<string, { issue: Issue | undefined; failed: boolean }>();
  issueIds.forEach((issueId, index) => {
    const query = issueQueries[index];
    issueState.set(issueId, { issue: query?.data, failed: Boolean(query?.isError) });
  });

  return (
    <section aria-labelledby="building-running-title" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="building-running-title" className="text-base font-semibold text-foreground">
          {t("building.running.title")}
        </h2>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          {runs ? <span>{t("building.running.summary", { running: runningCount, queued: queuedCount })}</span> : null}
          <Link to="/agents/all" className="font-medium text-foreground underline-offset-4 hover:underline">
            {t("building.running.allAgents")}
          </Link>
        </div>
      </div>

      {error ? <SectionError title={t("building.sectionError")} error={error} onRetry={onRetry} /> : null}
      {isLoading ? <p className="text-sm text-muted-foreground">{t("common.loading")}</p> : null}
      {!isLoading && !error && shown.length === 0 ? (
        <p className="rounded-xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
          {t("building.running.empty")}
        </p>
      ) : null}

      {shown.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-xl text-left text-sm">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-medium">{t("building.running.agent")}</th>
                <th scope="col" className="px-4 py-2.5 font-medium">{t("building.running.task")}</th>
                <th scope="col" className="px-4 py-2.5 font-medium">{t("building.running.room")}</th>
                <th scope="col" className="px-4 py-2.5 font-medium">{t("building.running.since")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((run) => {
                const room = roomOfAgent(run.agentId);
                const since = run.startedAt ?? run.createdAt;
                const elapsed = minutesSince(since, now);
                const state = run.issueId ? issueState.get(run.issueId) : undefined;
                const issue = state?.issue;
                return (
                  <tr key={run.id} className="border-t border-border first:border-t-0 align-top">
                    <td className="px-4 py-3">
                      <Link
                        to={agentHref({ id: run.agentId }, urlKeyOf(run.agentId))}
                        className="inline-flex items-center gap-2 font-medium text-foreground hover:underline"
                      >
                        <AgentBadge name={run.agentName} />
                        <span>{run.agentName}</span>
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        {run.status === "queued" ? (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
                            {t("building.running.queued")}
                          </span>
                        ) : null}
                        {!run.issueId ? (
                          <span className="text-muted-foreground">{t("building.running.noTask")}</span>
                        ) : issue ? (
                          <Link
                            to={`/issues/${issue.identifier ?? issue.id}`}
                            className="inline-flex min-w-0 items-baseline gap-2 text-foreground hover:underline"
                          >
                            {issue.identifier ? (
                              <span className="font-mono text-xs text-muted-foreground">{issue.identifier}</span>
                            ) : null}
                            <span>{issue.title}</span>
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">
                            {state?.failed ? t("building.running.taskUnavailable") : t("building.running.taskLoading")}
                          </span>
                        )}
                      </div>
                      {run.currentStatusMessage ? (
                        <p className="mt-1 text-xs text-muted-foreground">{run.currentStatusMessage}</p>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      {room ? (
                        <Link to={`/rooms/${room.key}`} className="inline-flex">
                          <RoomChip name={room.name} color={room.color} />
                        </Link>
                      ) : (
                        <span className="text-xs text-muted-foreground">{t("building.running.noRoom")}</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                      {elapsed !== null
                        ? t("building.running.elapsed", {
                            time: formatDeadline(since, i18n.language, now),
                            elapsed: formatElapsed(elapsed, i18n.language),
                          })
                        : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
