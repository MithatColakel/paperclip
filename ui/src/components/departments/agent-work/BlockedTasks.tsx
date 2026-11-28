import { useState } from "react";
import { CircleAlert } from "lucide-react";
import type { AgentWorkAgent, AgentWorkBlockedTask } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "../../../lib/utils";
import { issueHref } from "../../../pages/departments/agent-work/model";
import { elapsedSince, formatDuration } from "../../../pages/departments/agent-work/time";
import { blockedKindCounts, blockedReasonText, blockerText } from "../../../pages/departments/agent-work/wording";
import { ShowAllToggle } from "./ShowAllToggle";
import { toneStyle } from "./tone";
import { useAgentWorkText } from "./useAgentWorkText";

/** Blocked tasks listed before "show all". */
const PREVIEW = 3;

function BlockedItem({ item, now }: { item: AgentWorkBlockedTask; now: number }) {
  const { t, language } = useAgentWorkText();
  const missing = item.kind === "missing";
  // Unfinished blockers first; finished ones are listed when nothing unfinished holds the task.
  const blockers = [...item.blockers, ...(item.resolvedBlockers ?? [])];
  const hiddenBlockers = item.hiddenBlockerCount + (item.hiddenResolvedBlockerCount ?? 0);
  const hint = missing
    ? t("agentWork.blocked.missingHint")
    : item.kind === "unblocked"
      ? t("agentWork.blocked.unblockedHint")
      : undefined;
  return (
    <li className="flex min-w-0 flex-col gap-0.5 py-1.5" data-kind={item.kind}>
      <Link
        to={issueHref(item)}
        className="min-w-0 truncate py-1 text-sm font-medium text-foreground underline-offset-4 hover:underline sm:py-0"
      >
        {item.identifier ? `${item.identifier} ${item.title}` : item.title}
      </Link>
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-snug text-muted-foreground">
        <span
          className={cn(missing ? "status-chip rounded-full border px-1.5 font-medium" : "font-medium text-foreground")}
          style={missing ? toneStyle("long") : undefined}
          title={hint}
        >
          {blockedReasonText(item, t, language, now)}
        </span>
        {item.since ? <span>· {t("agentWork.blocked.since", { age: formatDuration(elapsedSince(item.since, now), t) })}</span> : null}
      </span>
      {item.note ? <span className="line-clamp-2 break-words text-xs text-muted-foreground">{item.note}</span> : null}
      {blockers.length > 0 || hiddenBlockers > 0 ? (
        <ul className="flex min-w-0 flex-col gap-0.5 text-xs text-muted-foreground">
          {blockers.map((blocker) => (
            <li key={blocker.id} className="min-w-0" data-blocker-status={blocker.status}>
              {/* The blocker opens itself: what it is, who holds it, how far it is. */}
              <Link
                to={issueHref(blocker)}
                title={blocker.title}
                className="block min-w-0 truncate py-1 underline-offset-4 hover:underline sm:py-0"
              >
                <span aria-hidden="true">↳ </span>
                {blockerText(blocker, t)}
                {blocker.release && item.kind !== "release"
                  ? ` · ${t("agentWork.blocked.blockerRelease", { release: blocker.release.label })}`
                  : ""}
              </Link>
            </li>
          ))}
          {hiddenBlockers > 0 ? (
            <li>
              <span aria-hidden="true">↳ </span>
              {t("agentWork.blocked.hiddenBlockers", { count: hiddenBlockers })}
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * Fork (agent work UX §C3): the agent's blocked tasks and what each waits
 * for: another task (its key, who holds it and its status), a release, a
 * decision, a person, a device, a date, an account limit, the agent's turn
 * (its blockers finished: "Engeli kalktı, sırasını bekliyor"), or "no reason
 * written". The counts by kind cover the listed tasks; tasks the viewer may
 * not read are only counted.
 */
export function BlockedTasks({ agent, now }: { agent: AgentWorkAgent; now: number }) {
  const { t } = useAgentWorkText();
  const [showAll, setShowAll] = useState(false);
  const { count, hiddenCount, items, byKind } = agent.blocked;
  if (count === 0) return null;
  const kinds = blockedKindCounts(byKind);
  // Readable tasks beyond the server's list limit: counted, not listed.
  const unlisted = Math.max(0, count - hiddenCount - items.length);
  const shown = showAll ? items : items.slice(0, PREVIEW);
  const listId = `agent-work-blocked-${agent.id}`;
  return (
    <section className="flex min-w-0 flex-col gap-1" aria-label={t("agentWork.blocked.listLabel")}>
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1 font-semibold text-foreground">
          <CircleAlert className="size-3 text-muted-foreground" aria-hidden="true" />
          {t("agentWork.blocked.title")}
        </span>
        <span>{t("agentWork.blocked.count", { count })}</span>
        {kinds.map((entry) => (
          <span key={entry.kind} data-blocked-kind={entry.kind}>
            · {t(`agentWork.blocked.kind.${entry.kind}`, { count: entry.count })}
          </span>
        ))}
      </p>
      {shown.length > 0 ? (
        <ul id={listId} className="flex min-w-0 flex-col divide-y divide-border/60">
          {shown.map((item) => (
            <BlockedItem key={item.id} item={item} now={now} />
          ))}
        </ul>
      ) : null}
      {items.length > PREVIEW ? (
        <ShowAllToggle expanded={showAll} total={items.length} controls={listId} onToggle={() => setShowAll((open) => !open)} />
      ) : null}
      {unlisted > 0 ? <p className="text-xs text-muted-foreground">{t("agentWork.flow.more", { count: unlisted })}</p> : null}
      {hiddenCount > 0 ? <p className="text-xs text-muted-foreground">{t("agentWork.blocked.hidden", { count: hiddenCount })}</p> : null}
    </section>
  );
}
