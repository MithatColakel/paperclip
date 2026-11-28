import { CircleDashed } from "lucide-react";
import type { AgentWorkAgent, AgentWorkState } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "../../../lib/utils";
import { groupByRoom, issueHref, stateCounts } from "../../../pages/departments/agent-work/model";
import { laneSlotUse, slotMeter } from "../../../pages/departments/agent-work/slots";
import { stateLine } from "../../../pages/departments/agent-work/wording";
import { AgentName } from "./AgentName";
import { BlockedTasks } from "./BlockedTasks";
import { QueuedRuns } from "./QueuedRuns";
import { RunCard } from "./RunCard";
import { ChatSlotMeterView, SlotMeterView } from "./SlotMeterView";
import { toneStyle, type WorkTone } from "./tone";
import { useAgentWorkText } from "./useAgentWorkText";
import { LimitNote, WaitingChip } from "./WaitNotes";

/** "Sırada" takes its own hue, so it never reads like "Boş" (gray) or "Bekliyor" (amber). */
const STATE_TONE: Record<AgentWorkState, WorkTone> = {
  running: "running",
  queued: "review",
  waiting: "waiting",
  idle: "idle",
};

/** Agent statuses shown next to the state word: the agent cannot start runs. */
const NOTED_STATUSES = ["paused", "error", "pending_approval"];

function QueueSummary({ agent }: { agent: AgentWorkAgent }) {
  const { t } = useAgentWorkText();
  const { count, items } = agent.queued;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="self-start rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-foreground">
        {t("agentWork.queue.count", { count })}
      </span>
      {items.length > 0 ? (
        <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground" aria-label={t("agentWork.queue.listLabel")}>
          {items.map((item) => (
            <li key={item.id} className="min-w-0">
              {/* The whole line opens the task, so it is easy to tap on a phone. */}
              <Link to={issueHref(item)} className="group block min-w-0 truncate py-1 sm:py-0">
                <span className="text-foreground underline-offset-4 group-hover:underline">
                  {item.identifier ?? item.title}
                </span>
                {item.identifier ? ` ${item.title}` : ""}
                {item.waitingDecision ? ` · ${t("agentWork.queue.afterDecision")}` : ""}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function FreeSlot({ max, queued }: { max: number; queued: number }) {
  const { t } = useAgentWorkText();
  return (
    <div className="flex min-w-0 flex-1 basis-44 flex-col justify-center gap-1 rounded-xl border border-dashed border-border bg-muted/40 p-3">
      <span className="text-sm font-semibold text-muted-foreground">{t("agentWork.freeSlot.title")}</span>
      <span className="text-xs leading-snug text-muted-foreground">
        {queued > 0 ? t("agentWork.freeSlot.withQueue", { max, count: queued }) : t("agentWork.freeSlot.text", { max })}
      </span>
    </div>
  );
}

/** The state word on its color: Çalışıyor, Sırada, Bekliyor, Boş. */
function StatePill({ state }: { state: AgentWorkState }) {
  const { t } = useAgentWorkText();
  return (
    <span
      className="status-chip inline-flex shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-semibold"
      style={toneStyle(STATE_TONE[state])}
      data-state={state}
    >
      <span className="status-fill size-1.5 rounded-full" aria-hidden="true" />
      {t(`agentWork.state.label.${state}`)}
    </span>
  );
}

/**
 * One agent: its name, its state in one line (§C1) and its places; then what
 * it runs, its runs in line with why it woke and their place (§C2), its
 * decisions and limit, its tasks in line, its blocked tasks with what each
 * waits for (§C3) and the tasks not started yet (§C4).
 */
function AgentRow({ agent, now }: { agent: AgentWorkAgent; now: number }) {
  const { t, language } = useAgentWorkText();
  // Fork (chat lane): chat turns in the chat slots stay off the normal meter.
  const lanes = laneSlotUse(agent);
  const meter = slotMeter(lanes.normalUsed, agent.maxConcurrentRuns);
  const running = agent.activeRuns.filter((run) => run.status === "running");
  const queuedRuns = agent.activeRuns.length - running.length;
  const statusNote =
    NOTED_STATUSES.includes(agent.status) && agent.stateReason !== "agent_status"
      ? t(`agentWork.agents.status.${agent.status}`)
      : null;
  const hasDetails =
    running.length > 0
    || queuedRuns > 0
    || agent.waiting.length > 0
    || (agent.limitWait !== null && agent.stateReason !== "limit")
    || agent.queued.count > 0
    || agent.blocked.count > 0
    || agent.notStarted.count > 0;

  return (
    <li className="flex min-w-0 flex-col gap-3 p-4" aria-label={agent.name} data-state={agent.state}>
      <div className="flex min-w-0 flex-col gap-2 @xl:flex-row @xl:items-start @xl:justify-between">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <AgentName agent={agent} size={24} />
            {agent.roomLead ? (
              <span
                className="rounded-full border border-border px-1.5 text-xs font-medium text-muted-foreground"
                title={t("agentWork.rooms.leadTitle")}
              >
                {t("agentWork.rooms.lead")}
              </span>
            ) : null}
          </span>
          <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground" data-testid="agent-state-line">
            <StatePill state={agent.state} />
            <span className="min-w-0 break-words">{stateLine(agent, t, language, now)}</span>
            {statusNote ? <span>· {statusNote}</span> : null}
          </p>
        </div>
        <div className="flex flex-col gap-1 @xl:shrink-0 @xl:items-end">
          <SlotMeterView used={lanes.normalUsed} max={agent.maxConcurrentRuns} compact={running.length === 0} />
          {lanes.showChat ? <ChatSlotMeterView used={lanes.chatUsed} total={lanes.chatTotal} /> : null}
        </div>
      </div>

      {hasDetails ? (
        <div className="flex min-w-0 flex-col gap-3 @3xl:pl-8">
          {running.length > 0 ? (
            <div className="flex min-w-0 flex-wrap items-stretch gap-3">
              {running.map((run) => (
                <RunCard key={run.id} agentId={agent.id} run={run} now={now} />
              ))}
              {meter.free > 0 && queuedRuns === 0 ? <FreeSlot max={meter.max} queued={agent.queued.count} /> : null}
            </div>
          ) : null}
          <QueuedRuns agent={agent} now={now} />
          {/* The state line already says "Limit dolu · Açılış: …" when the limit is what the agent waits for. */}
          {(agent.limitWait && agent.stateReason !== "limit") || agent.waiting.length > 0 ? (
            <div className="flex min-w-0 flex-wrap items-start gap-2">
              {agent.limitWait && agent.stateReason !== "limit" ? <LimitNote wait={agent.limitWait} now={now} /> : null}
              {agent.waiting.map((item) => (
                <WaitingChip key={`${item.subjectKind}:${item.subjectId}`} item={item} now={now} className="max-w-sm" />
              ))}
            </div>
          ) : null}
          {agent.queued.count > 0 ? <QueueSummary agent={agent} /> : null}
          <BlockedTasks agent={agent} now={now} />
          {agent.notStarted.count > 0 ? (
            <p
              className="inline-flex items-center gap-1.5 self-start rounded-full border border-dashed border-border px-2 py-0.5 text-xs text-muted-foreground"
              title={t("agentWork.notStarted.hint")}
              data-testid="agent-not-started"
            >
              <CircleDashed className="size-3 shrink-0" aria-hidden="true" />
              {t("agentWork.notStarted.count", { count: agent.notStarted.count })}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function StateCountsLine({ agents, className }: { agents: AgentWorkAgent[]; className?: string }) {
  const { t } = useAgentWorkText();
  return (
    <span className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground", className)}>
      {stateCounts(agents).map(({ state, count }) => (
        <span key={state} className="inline-flex items-center gap-1">
          <span className="status-fill size-2 rounded-full" style={toneStyle(STATE_TONE[state])} aria-hidden="true" />
          {t("agentWork.rooms.stateCount", { label: t(`agentWork.state.label.${state}`), count })}
        </span>
      ))}
    </span>
  );
}

interface AgentsViewProps {
  agents: AgentWorkAgent[];
  now: number;
  /** The company has no rooms (UI tour A3): one plain list, with no room heading. */
  roomless?: boolean;
}

/**
 * "Ajana göre" (fork, UX fixes of 2026-11-27 §C): every agent, always shown,
 * grouped by room in the owner's order (agents without a room last), each
 * with its state in one line.
 */
export function AgentsView({ agents, now, roomless = false }: AgentsViewProps) {
  const { t } = useAgentWorkText();
  const groups = groupByRoom(agents);
  if (roomless) {
    // Without rooms every agent is in one list; the line above already counts its states.
    return (
      <div className="@container flex flex-col gap-6">
        <StateCountsLine agents={agents} className="text-sm" />
        <ul
          aria-label={t("agentWork.rooms.allAgents")}
          className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card"
        >
          {agents.map((agent) => (
            <AgentRow key={agent.id} agent={agent} now={now} />
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="@container flex flex-col gap-6">
      <StateCountsLine agents={agents} className="text-sm" />
      {groups.map((group) => {
        const headingId = `agent-work-room-${group.room?.id ?? "none"}`;
        return (
          <section key={group.room?.id ?? "none"} aria-labelledby={headingId} className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id={headingId} className="flex flex-wrap items-center gap-2 text-base font-semibold text-foreground">
                {group.room ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full bg-muted-foreground"
                      style={group.room.color ? { backgroundColor: group.room.color } : undefined}
                    />
                    {group.room.name}
                  </span>
                ) : (
                  t("agentWork.rooms.none")
                )}
                <span className="text-sm font-medium text-muted-foreground">
                  {t("agentWork.rooms.agents", { count: group.agents.length })}
                </span>
              </h2>
              <StateCountsLine agents={group.agents} />
            </div>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {group.agents.map((agent) => (
                <AgentRow key={agent.id} agent={agent} now={now} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
