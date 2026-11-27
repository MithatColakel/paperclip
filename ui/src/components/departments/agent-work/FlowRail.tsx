import type { ComponentType } from "react";
import { BadgeCheck, CheckCircle2, ChevronRight, Clock, Eye, Hourglass, ListOrdered, UserX } from "lucide-react";
import { DEPARTMENT_COORDINATOR_IDLE_HOURS, type AgentWorkResponse } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { flowWaitFacts, railFacts, type FlowWaitFact } from "../../../pages/departments/agent-work/model";
import { elapsedSince, formatDayTime, formatDuration } from "../../../pages/departments/agent-work/time";
import { toneStyle, type WorkTone } from "./tone";
import { useAgentWorkText } from "./useAgentWorkText";

interface RailRow {
  key: string;
  icon: ComponentType<{ className?: string }>;
  tone: WorkTone;
  label: string;
  value: string;
  lines: string[];
  /** Fork (flow-waits): rooms to open from this row. */
  links?: Array<{ key: string; to: string; label: string }>;
}

/** "Akışta nerede bekliyoruz?": where work waits, from the live numbers. */
export function FlowRail({
  data,
  now,
}: {
  data: Pick<AgentWorkResponse, "agents" | "flow"> & Partial<Pick<AgentWorkResponse, "flowWaits">>;
  now: number;
}) {
  const { t, language } = useAgentWorkText();
  const facts = railFacts(data);
  const waits = flowWaitFacts(data);
  const age = (iso: string | null) => formatDuration(elapsedSince(iso, now), t);
  const taskName = (task: { identifier: string | null; title: string } | null) => task?.identifier ?? task?.title ?? "";
  /** "En eskisi: 4 sa · VPN-3", or only the age when the oldest task is not one the viewer may see. */
  const oldestLine = (oldestSince: string | null, task: { identifier: string | null; title: string } | null) =>
    oldestSince
      ? task
        ? t("agentWork.rail.oldestWithTask", { age: age(oldestSince), task: taskName(task) })
        : t("agentWork.rail.oldest", { age: age(oldestSince) })
      : null;
  /** Fork (flow-waits): a wait row of the rooms, with a link to each room that has such a task. */
  const waitRow = (
    key: string,
    icon: RailRow["icon"],
    tone: WorkTone,
    label: string,
    fact: FlowWaitFact,
    hint?: string,
  ): RailRow => ({
    key,
    icon,
    tone,
    label,
    value: t("agentWork.rail.tasks", { count: fact.count }),
    lines: [hint ?? null, oldestLine(fact.oldestSince, fact.oldestTask)].filter((line): line is string => Boolean(line)),
    links: fact.rooms.map((room) => ({
      key: room.key,
      to: room.href,
      label: t("agentWork.rail.waitRoom", { room: room.name, count: room.count }),
    })),
  });

  const rows: RailRow[] = [
    {
      key: "decisions",
      icon: BadgeCheck,
      tone: "waiting",
      label: t("agentWork.rail.decisions"),
      value: t("agentWork.rail.tasks", { count: facts.decisions.count }),
      lines:
        facts.decisions.count > 0
          ? [
            oldestLine(facts.decisions.oldestSince, facts.decisions.oldestTask),
            facts.decisions.deciders.length > 0
              ? t("agentWork.rail.decisionsDeciders", { names: facts.decisions.deciders.join(", ") })
              : null,
          ].filter((line): line is string => Boolean(line))
          : [t("agentWork.rail.decisionsNone")],
    },
    // Fork (flow-waits): shown only when something waits, so an empty company stays quiet.
    ...(waits.unassigned
      ? [waitRow("unassigned", UserX, "waiting", t("agentWork.rail.unassigned"), waits.unassigned)]
      : []),
    ...(waits.coordinator
      ? [
        waitRow(
          "coordinator",
          Hourglass,
          "long",
          t("agentWork.rail.coordinator"),
          waits.coordinator,
          t("agentWork.rail.coordinatorHint", { hours: DEPARTMENT_COORDINATOR_IDLE_HOURS }),
        ),
      ]
      : []),
    {
      key: "queue",
      icon: ListOrdered,
      tone: "queued",
      label: t("agentWork.rail.queue"),
      value: t("agentWork.rail.tasks", { count: facts.queue.count }),
      lines:
        facts.queue.leaders.length > 0
          ? [
            t("agentWork.rail.queueLeaders", {
              list: facts.queue.leaders.map((leader) => `${leader.name} ${leader.count}`).join(", "),
            }),
          ]
          : facts.queue.count === 0
            ? [t("agentWork.rail.queueNone")]
            : [],
    },
    {
      key: "review",
      icon: Eye,
      tone: "review",
      label: t("agentWork.rail.review"),
      value: t("agentWork.rail.tasks", { count: facts.review.count }),
      lines:
        facts.review.count > 0
          ? [oldestLine(facts.review.oldestSince, facts.review.oldestTask)].filter((line): line is string => Boolean(line))
          : [t("agentWork.rail.reviewNone")],
    },
    {
      key: "limits",
      icon: Clock,
      tone: "limit",
      label: t("agentWork.rail.limits"),
      value: t("agentWork.rail.agentsValue", { count: facts.limits.count }),
      lines:
        facts.limits.count > 0
          ? facts.limits.agents.map((agent) =>
            [
              agent.name,
              agent.resumeAt
                ? t("agentWork.limit.resumes", { time: formatDayTime(agent.resumeAt, language, now) })
                : t("agentWork.limit.unknown"),
            ].join(" · "),
          )
          : [t("agentWork.rail.limitsNone")],
    },
    {
      key: "done",
      icon: CheckCircle2,
      tone: "done",
      label: t("agentWork.rail.doneToday"),
      value: t("agentWork.rail.tasks", { count: facts.doneToday }),
      lines: [t("agentWork.rail.doneHint")],
    },
  ];

  return (
    <section aria-labelledby="agent-work-rail" className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
      <h2 id="agent-work-rail" className="text-sm font-semibold text-foreground">
        {t("agentWork.rail.title")}
      </h2>
      <ul className="flex flex-col">
        {rows.map((row) => (
          <li key={row.key} className="flex items-start gap-2.5 border-t border-border py-2.5 first:border-t-0" data-rail={row.key}>
            <span
              aria-hidden="true"
              className="status-chip flex size-7 shrink-0 items-center justify-center rounded-lg border"
              style={toneStyle(row.tone)}
            >
              <row.icon className="size-3.5" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex min-w-0 items-baseline justify-between gap-2">
                <span className="min-w-0 break-words text-sm font-medium text-foreground">{row.label}</span>
                <span className="whitespace-nowrap text-sm font-semibold tabular-nums text-foreground">{row.value}</span>
              </span>
              {/* Names and titles come from data and may be one long word: let them wrap. */}
              {row.lines.map((line, index) => (
                <span key={`${row.key}-${index}`} className="min-w-0 break-words text-xs leading-snug text-muted-foreground">
                  {line}
                </span>
              ))}
              {row.links && row.links.length > 0 ? (
                <ul aria-label={t("agentWork.rail.waitRoomsLabel", { label: row.label })} className="flex flex-wrap gap-x-3">
                  {row.links.map((link) => (
                    <li key={link.key} className="min-w-0">
                      <Link
                        to={link.to}
                        className="inline-flex min-h-9 items-center break-words text-xs font-medium text-foreground underline underline-offset-4 hover:no-underline sm:min-h-7"
                      >
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <Link
        to="/decision-center"
        className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-foreground underline-offset-4 hover:underline sm:min-h-9"
      >
        {t("agentWork.rail.openDecisions")}
        <ChevronRight className="size-3.5" aria-hidden="true" />
      </Link>
    </section>
  );
}
