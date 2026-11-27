import type { AgentWorkAgent, AgentWorkFlow, AgentWorkFlowItem, AgentWorkFlowStage } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { flowItemHref, flowItemKey, runSourceKey } from "../../../pages/departments/agent-work/model";
import { elapsedSince, formatDayTime, formatDuration } from "../../../pages/departments/agent-work/time";
import { AgentAvatar } from "../../AgentAvatar";
import { toneStyle, type WorkTone } from "./tone";
import { useAgentWorkText } from "./useAgentWorkText";

type StageKey = keyof AgentWorkFlow;

const STAGES: ReadonlyArray<{ key: StageKey; tone: WorkTone }> = [
  { key: "queued", tone: "queued" },
  { key: "running", tone: "running" },
  { key: "inReview", tone: "review" },
  { key: "waitingDecision", tone: "waiting" },
  { key: "doneToday", tone: "done" },
];

function FlowChip({
  stage,
  item,
  agent,
  now,
}: {
  stage: StageKey;
  item: AgentWorkFlowItem;
  agent: AgentWorkAgent | undefined;
  now: number;
}) {
  const { t, language } = useAgentWorkText();
  const href = flowItemHref(item);
  const who = agent?.name ?? item.assigneeUserName ?? t("agentWork.flow.unassigned");
  const when = item.since
    ? stage === "doneToday"
      ? formatDayTime(item.since, language, now)
      : formatDuration(elapsedSince(item.since, now), t)
    : null;
  const deciders = item.deciders.map((person) => person.name).filter((name): name is string => Boolean(name));
  const sub =
    stage === "waitingDecision"
      ? [t("agentWork.flow.deciders", { names: deciders.length > 0 ? deciders.join(", ") : t("decisionCenter.noDeciders") }), when]
      : [who, when, item.issue ? null : t("agentWork.run.noTask")];
  const runKind = item.run ? t(`agentWork.run.source.${runSourceKey(item.run.invocationSource)}`) : "";
  if (!href) return null;
  return (
    <li>
      <Link
        to={href}
        className="flex min-w-0 items-start gap-2 rounded-lg border border-border bg-card p-2 text-xs leading-snug hover:bg-accent"
      >
        {agent ? (
          <AgentAvatar agent={{ id: agent.id, name: agent.name, appearance: agent.appearance }} size={20} />
        ) : (
          <span aria-hidden="true" className="size-5 shrink-0 rounded-md bg-muted" />
        )}
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="line-clamp-2 break-words font-medium text-foreground">
            {item.issue ? (
              <>
                {item.issue.identifier ? <span className="font-mono">{item.issue.identifier} </span> : null}
                {item.issue.title}
              </>
            ) : (
              runKind
            )}
          </span>
          <span className="break-words text-muted-foreground">{sub.filter(Boolean).join(" · ")}</span>
          {item.waitingForSlot ? (
            <span className="status-chip self-start rounded-full border px-2 font-medium" style={toneStyle("queued")}>
              {t("agentWork.run.waitingPlace")}
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

function FlowColumn({
  stageKey,
  tone,
  stage,
  agentById,
  now,
}: {
  stageKey: StageKey;
  tone: WorkTone;
  stage: AgentWorkFlowStage;
  agentById: Map<string, AgentWorkAgent>;
  now: number;
}) {
  const { t } = useAgentWorkText();
  const hidden = stage.count - stage.items.length;
  const headingId = `agent-work-flow-${stageKey}`;
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-muted/30 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="inline-flex items-center gap-1.5 text-sm font-semibold leading-tight text-foreground">
          <span className="status-fill size-2 shrink-0 rounded-full" style={toneStyle(tone)} aria-hidden="true" />
          {t(`agentWork.flow.stages.${stageKey}`)}
        </h3>
        <span className="rounded-full border border-border bg-background px-2 text-xs font-semibold tabular-nums text-foreground">
          {stage.count}
        </span>
      </div>
      <span className="text-xs text-muted-foreground">
        {stageKey === "doneToday"
          ? t("agentWork.flow.doneHint")
          : stage.oldestSince
            ? t("agentWork.flow.oldest", { age: formatDuration(elapsedSince(stage.oldestSince, now), t) })
            : t("agentWork.flow.empty")}
      </span>
      {stage.items.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {stage.items.map((item) => (
            <FlowChip
              key={flowItemKey(item)}
              stage={stageKey}
              item={item}
              agent={item.assigneeAgentId ? agentById.get(item.assigneeAgentId) : undefined}
              now={now}
            />
          ))}
        </ul>
      ) : null}
      {hidden > 0 ? (
        <span className="text-xs text-muted-foreground">{t("agentWork.flow.more", { count: hidden })}</span>
      ) : null}
    </section>
  );
}

interface FlowViewProps {
  flow: AgentWorkFlow;
  agents: AgentWorkAgent[];
  now: number;
}

/** "Akış": the stages work passes through, with real counts and a few tasks each. */
export function FlowView({ flow, agents, now }: FlowViewProps) {
  const { t } = useAgentWorkText();
  const agentById = new Map(agents.map((agent) => [agent.id, agent]));
  return (
    <section aria-labelledby="agent-work-flow" className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="agent-work-flow" className="text-base font-semibold text-foreground">
          {t("agentWork.flow.title")}{" "}
          <span className="text-sm font-medium text-muted-foreground">{t("agentWork.flow.subtitle")}</span>
        </h2>
        <Link
          to="/issues"
          className="inline-flex min-h-11 items-center text-xs font-medium text-foreground underline-offset-4 hover:underline sm:min-h-0"
        >
          {t("agentWork.flow.openTasks")}
        </Link>
      </div>
      <div className="@container">
        <div className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-3 @6xl:grid-cols-5">
          {STAGES.map(({ key, tone }) => (
            <FlowColumn key={key} stageKey={key} tone={tone} stage={flow[key]} agentById={agentById} now={now} />
          ))}
        </div>
      </div>
      <p className="text-sm leading-relaxed text-muted-foreground">{t("agentWork.flow.twoStages")}</p>
    </section>
  );
}
