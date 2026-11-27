import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { AgentWorkAgent } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { RoomChip } from "../RoomChip";
import { groupAgents, issueHref, runCounts } from "../../../pages/departments/agent-work/model";
import { laneSlotUse, runningCount, slotMeter } from "../../../pages/departments/agent-work/slots";
import { formatDayTime } from "../../../pages/departments/agent-work/time";
import { AgentName } from "./AgentName";
import { RunCard } from "./RunCard";
import { ChatSlotMeterView, SlotMeterView } from "./SlotMeterView";
import { agentStatusTone, toneStyle } from "./tone";
import { useAgentWorkText } from "./useAgentWorkText";
import { LimitNote, WaitingChip } from "./WaitNotes";

const IDLE_LIST_ID = "agent-work-idle-agents";

function QueueSummary({ agent }: { agent: AgentWorkAgent }) {
  const { t } = useAgentWorkText();
  const { count, items } = agent.queued;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span
        className={
          count > 0
            ? "self-start rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-foreground"
            : "self-start rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground"
        }
      >
        {count > 0 ? t("agentWork.queue.count", { count }) : t("agentWork.queue.empty")}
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

function WorkingAgentRow({ agent, now }: { agent: AgentWorkAgent; now: number }) {
  const running = runningCount(agent.activeRuns);
  // Fork (chat lane): chat turns in the chat slots stay off the normal meter.
  const lanes = laneSlotUse(agent);
  const meter = slotMeter(lanes.normalUsed, agent.maxConcurrentRuns);
  const queuedRuns = agent.activeRuns.length - running;
  return (
    <li className="flex flex-col gap-4 p-4 @3xl:flex-row @3xl:items-start" aria-label={agent.name}>
      <div className="flex min-w-0 flex-col gap-2 @3xl:w-48 @3xl:shrink-0">
        <AgentName agent={agent} />
        {agent.room ? <RoomChip name={agent.room.name} color={agent.room.color} className="self-start" /> : null}
        <SlotMeterView used={lanes.normalUsed} max={agent.maxConcurrentRuns} />
        {lanes.showChat ? <ChatSlotMeterView used={lanes.chatUsed} total={lanes.chatTotal} /> : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap items-stretch gap-3">
        {agent.activeRuns.map((run) => (
          <RunCard key={run.id} agentId={agent.id} run={run} now={now} />
        ))}
        {meter.free > 0 && queuedRuns === 0 ? <FreeSlot max={meter.max} queued={agent.queued.count} /> : null}
      </div>
      <div className="flex min-w-0 flex-col gap-2 @3xl:w-52 @3xl:shrink-0">
        <QueueSummary agent={agent} />
        {agent.waiting.map((item) => (
          <WaitingChip key={`${item.subjectKind}:${item.subjectId}`} item={item} now={now} />
        ))}
        {agent.limitWait ? <LimitNote wait={agent.limitWait} now={now} className="self-start" /> : null}
      </div>
    </li>
  );
}

function WaitingAgentRow({ agent, now }: { agent: AgentWorkAgent; now: number }) {
  const { t } = useAgentWorkText();
  const statusKey = ["paused", "error", "pending_approval"].includes(agent.status) ? agent.status : "idle";
  return (
    <li className="flex flex-col gap-2 px-4 py-3 @xl:flex-row @xl:items-start @xl:gap-4" aria-label={agent.name}>
      <div className="flex min-w-0 flex-col gap-1 @xl:w-56 @xl:shrink-0">
        <AgentName agent={agent} size={24} />
        <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          {agent.room ? <RoomChip name={agent.room.name} color={agent.room.color} /> : null}
          <span className="inline-flex items-center gap-1">
            <span className="status-fill size-2 rounded-full" style={toneStyle(agentStatusTone(statusKey))} aria-hidden="true" />
            {t(`agentWork.agents.status.${statusKey}`)}
          </span>
        </span>
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-2">
        {agent.limitWait ? <LimitNote wait={agent.limitWait} now={now} /> : null}
        {agent.waiting.map((item) => (
          <WaitingChip key={`${item.subjectKind}:${item.subjectId}`} item={item} now={now} className="max-w-sm" />
        ))}
        {agent.queued.count > 0 ? <QueueSummary agent={agent} /> : null}
      </div>
      <div className="flex flex-col gap-1 @xl:shrink-0">
        <SlotMeterView used={0} max={agent.maxConcurrentRuns} compact />
        {agent.chatLaneSlots > 0 ? <ChatSlotMeterView used={0} total={agent.chatLaneSlots} /> : null}
      </div>
    </li>
  );
}

function IdleAgentCard({ agent, now }: { agent: AgentWorkAgent; now: number }) {
  const { t, language } = useAgentWorkText();
  const statusKey = ["paused", "error", "pending_approval"].includes(agent.status) ? agent.status : null;
  return (
    <li className="flex min-h-12 min-w-0 flex-col gap-0.5 rounded-lg border border-border bg-card px-3 py-2">
      <AgentName agent={agent} size={20} nameClassName="font-medium" />
      <span className="truncate text-xs text-muted-foreground">
        {[
          agent.room?.name,
          statusKey ? t(`agentWork.agents.status.${statusKey}`) : null,
          agent.lastRunAt
            ? t("agentWork.agents.lastRun", { time: formatDayTime(agent.lastRunAt, language, now) })
            : t("agentWork.agents.neverRan"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
    </li>
  );
}

interface AgentsViewProps {
  agents: AgentWorkAgent[];
  now: number;
}

/** "Ajana göre": working agents with their runs, agents whose work waits, and idle agents behind a toggle. */
export function AgentsView({ agents, now }: AgentsViewProps) {
  const { t } = useAgentWorkText();
  const [showIdle, setShowIdle] = useState(false);
  const groups = groupAgents(agents);
  // Counted like the page header: a queued run waits for a place and is not running yet.
  const runs = runCounts(groups.working);

  return (
    <div className="@container flex flex-col gap-6">
      <section aria-labelledby="agent-work-working" className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="agent-work-working" className="text-base font-semibold text-foreground">
            {t("agentWork.agents.workingTitle")}{" "}
            <span className="text-sm font-medium text-muted-foreground">
              {runs.queued > 0
                ? t("agentWork.agents.workingCountQueued", {
                  agents: groups.working.length,
                  runs: runs.running,
                  queued: runs.queued,
                })
                : t("agentWork.agents.workingCount", { agents: groups.working.length, runs: runs.running })}
            </span>
          </h2>
          <span className="text-xs text-muted-foreground">{t("agentWork.agents.workingHint")}</span>
        </div>
        {groups.working.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
            {t("agentWork.agents.noneWorking")}
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {groups.working.map((agent) => (
              <WorkingAgentRow key={agent.id} agent={agent} now={now} />
            ))}
          </ul>
        )}
      </section>

      {groups.waiting.length > 0 ? (
        <section aria-labelledby="agent-work-waiting" className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="agent-work-waiting" className="text-base font-semibold text-foreground">
              {t("agentWork.agents.waitingTitle")}{" "}
              <span className="text-sm font-medium text-muted-foreground">
                {t("agentWork.agents.waitingCount", { count: groups.waiting.length })}
              </span>
            </h2>
            <span className="text-xs text-muted-foreground">{t("agentWork.agents.waitingHint")}</span>
          </div>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {groups.waiting.map((agent) => (
              <WaitingAgentRow key={agent.id} agent={agent} now={now} />
            ))}
          </ul>
        </section>
      ) : null}

      {groups.idle.length > 0 ? (
        <section className="flex flex-col gap-2.5">
          <button
            type="button"
            aria-expanded={showIdle}
            aria-controls={IDLE_LIST_ID}
            onClick={() => setShowIdle((open) => !open)}
            className="inline-flex min-h-9 items-center gap-2 self-start rounded-lg border border-border bg-background px-3 text-sm text-foreground hover:bg-accent"
          >
            {showIdle ? (
              <ChevronDown className="size-4 text-muted-foreground" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
            )}
            <span className="status-fill size-2 rounded-full" style={toneStyle("idle")} aria-hidden="true" />
            {showIdle
              ? t("agentWork.agents.idleHide", { count: groups.idle.length })
              : t("agentWork.agents.idleShow", { count: groups.idle.length })}
          </button>
          {showIdle ? (
            <ul id={IDLE_LIST_ID} className="grid gap-2 @lg:grid-cols-2 @3xl:grid-cols-3">
              {groups.idle.map((agent) => (
                <IdleAgentCard key={agent.id} agent={agent} now={now} />
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
