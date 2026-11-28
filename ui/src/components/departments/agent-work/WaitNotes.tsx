import { BadgeCheck, Clock } from "lucide-react";
import type { AgentWorkLimitWait, AgentWorkWaitingItem } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "../../../lib/utils";
import { issueHref } from "../../../pages/departments/agent-work/model";
import { elapsedSince, formatDuration } from "../../../pages/departments/agent-work/time";
import { limitOpensText } from "../../../pages/departments/agent-work/wording";
import { toneStyle } from "./tone";
import { useAgentWorkText } from "./useAgentWorkText";

/** "Karar bekliyor · Ayşe · 4 sa" and the question, linking to the task. */
export function WaitingChip({ item, now, className }: { item: AgentWorkWaitingItem; now: number; className?: string }) {
  const { t } = useAgentWorkText();
  const names = item.deciders.map((person) => person.name).filter((name): name is string => Boolean(name));
  const who = names.length > 0 ? names.join(", ") : t("decisionCenter.noDeciders");
  const age = formatDuration(elapsedSince(item.since, now), t);
  const detail = item.question ?? (item.subjectKind === "approval" ? t("agentWork.waiting.approval") : item.issue.title);
  return (
    <Link
      to={issueHref(item.issue)}
      className={cn("status-chip flex min-w-0 flex-col gap-0.5 rounded-lg border px-2.5 py-1.5 text-xs leading-snug", className)}
      style={toneStyle("waiting")}
    >
      <span className="flex min-w-0 items-start gap-1.5 font-semibold">
        <BadgeCheck className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">
          {t("agentWork.waiting.decision", { who, age })}
          {item.urgency === "urgent" ? ` · ${t("common.urgent")}` : ""}
        </span>
      </span>
      <span className="line-clamp-2 break-words">
        {item.issue.identifier ? <span className="font-mono">{item.issue.identifier} · </span> : null}
        {detail}
      </span>
    </Link>
  );
}

/** "Limit bekliyor · Açılış: 27 Kas 09:00" (or that the opening time has passed and a retry is awaited). */
export function LimitNote({ wait, now, className }: { wait: AgentWorkLimitWait; now: number; className?: string }) {
  const { t, language } = useAgentWorkText();
  const label = wait.reason === "credit_balance" ? t("agentWork.limit.credit") : t("agentWork.limit.label");
  const when = limitOpensText(wait.resumeAt, t, language, now);
  return (
    <span
      className={cn("status-chip inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium", className)}
      style={toneStyle("limit")}
      title={t("agentWork.limit.rule")}
    >
      <Clock className="size-3 shrink-0" aria-hidden="true" />
      <span>
        {label} · {when}
      </span>
    </span>
  );
}
