import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { heartbeatsApi } from "../../../api/heartbeats";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ToneChip } from "../creative/CreativeChips";
import { agentRunState, type AgentRunStateKind } from "./design-model";

const TONE: Record<AgentRunStateKind, string> = {
  running: "--status-task-in_progress",
  queued: "--status-task-todo",
  idle: "--status-task-backlog",
};

interface AgentRunStateProps {
  /** The task the agent works on (a design proposal's task). */
  issueId: string;
  /** Who works on it, shown before the state. */
  agentName?: string | null;
  /**
   * Called once each time the agent's work on the task ends (running or queued, then idle), so the page can
   * read what the run left (a reply, a new revision, a decision) without a reload.
   */
  onWorkEnded?: () => void;
}

/** Whether the agent works on the task now, waits in its queue, or is idle ("Çalışıyor", "Sırada", "Boşta"). */
export function AgentRunState({ issueId, agentName, onWorkEnded }: AgentRunStateProps) {
  const { t } = useForkTranslation();
  const query = useQuery({
    queryKey: queryKeys.issues.liveRuns(issueId),
    queryFn: () => heartbeatsApi.liveRunsForIssue(issueId),
    refetchInterval: 10_000,
  });
  const state = agentRunState(query.data);
  // Only a read answer counts for the change: while loading the state reads "idle" without data.
  const settled = query.isSuccess ? state : null;
  const previous = useRef<AgentRunStateKind | null>(null);
  const onWorkEndedRef = useRef(onWorkEnded);
  useEffect(() => {
    onWorkEndedRef.current = onWorkEnded;
  }, [onWorkEnded]);
  useEffect(() => {
    if (settled === null) return;
    const before = previous.current;
    previous.current = settled;
    if (settled === "idle" && (before === "running" || before === "queued")) onWorkEndedRef.current?.();
  }, [settled]);
  if (query.isError) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
      <span className="sr-only">{t("designs.runState.label")}</span>
      {agentName ? <span className="font-medium text-foreground">{agentName}</span> : null}
      <ToneChip tone={TONE[state]}>{t(`designs.runState.${state}`)}</ToneChip>
    </span>
  );
}
