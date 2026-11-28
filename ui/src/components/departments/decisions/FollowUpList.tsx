import { useId, useState, type ReactNode } from "react";
import type { DecisionHistoryItem } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { ToneChip } from "../creative/CreativeChips";
import { decisionDetailPath } from "./decision-list-model";
import { FOLLOW_UP_VISIBLE, HISTORY_DEFAULT_DAYS, followUpView, historyQuestion, taskHref } from "./decision-history-model";

/**
 * "Sonra ne oldu" of one decision: what happened to its work, in a tinted chip;
 * yellow with the hours when work that should move has not moved for more
 * than a day. A long wait reason shows at most two lines (the whole note is in
 * the tooltip, read out by screen readers, and on the task page).
 */
export function FollowUpStatus({
  item,
}: {
  item: Pick<DecisionHistoryItem, "followUp" | "idle" | "idleHours" | "waitReason" | "outcome">;
}) {
  const { t } = useForkTranslation();
  const view = followUpView(item);
  const words = t(view.key, view.values);
  return (
    <ToneChip tone={view.tone} className="status-chip-strong max-w-full flex-wrap rounded-2xl">
      <span className="line-clamp-2 min-w-0 whitespace-normal break-words" title={words}>
        {words}
      </span>
      {view.idleHours !== null ? (
        <span className="shrink-0 font-semibold">· {t("decisionCenter.history.hours", { hours: view.idleHours })}</span>
      ) : null}
    </ToneChip>
  );
}

interface FollowUpListProps {
  /** The follow-up rows (`decisionFollowUps`): approved work not finished yet, longest idle first. */
  items: DecisionHistoryItem[];
  /** The server's summary: open approved tasks and how many of them have not moved for a day. */
  summary: { openApproved: number; idleOver24h: number };
  /** The window the rows come from (the default window, as the Building chip's). */
  days?: number;
}

/**
 * "Takipte" (fork, UI tour B5): the work the person approved in the default
 * window that is not finished yet, the longest idle first, above their
 * decision history.
 */
export function FollowUpList({ items, summary, days = HISTORY_DEFAULT_DAYS }: FollowUpListProps) {
  const { t } = useForkTranslation();
  const headingId = useId();
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? items : items.slice(0, FOLLOW_UP_VISIBLE);

  return (
    <FollowUpFrame headingId={headingId} days={days}>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("decisionCenter.followUp.empty")}</p>
      ) : (
        <>
          <p className="text-sm text-foreground">
            {t("decisionCenter.followUp.summary", { open: summary.openApproved, idle: summary.idleOver24h })}
          </p>
          <ul id={listId} className="flex flex-col divide-y divide-border">
            {shown.map((item) => (
              <li key={`${item.subjectKind}:${item.subjectId}`} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <Link
                    to={decisionDetailPath(item)}
                    className="text-sm font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    {historyQuestion(item, t)}
                  </Link>
                  {item.task ? (
                    <span className="truncate text-xs text-muted-foreground">
                      {item.task.identifier ? `${item.task.identifier} · ` : ""}
                      {item.task.title}
                    </span>
                  ) : null}
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-2 sm:max-w-sm sm:shrink-0 sm:justify-end">
                  <FollowUpStatus item={item} />
                  {item.task ? (
                    <Button asChild variant="outline" size="sm" className="h-11 sm:h-8">
                      <Link to={taskHref(item.task)}>{t("decisionCenter.history.openTask")}</Link>
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
          {items.length > FOLLOW_UP_VISIBLE ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-11 self-start sm:h-8"
              aria-expanded={expanded}
              aria-controls={listId}
              onClick={() => setExpanded((current) => !current)}
            >
              {expanded ? t("decisionCenter.followUp.showLess") : t("decisionCenter.followUp.showAll", { count: items.length })}
            </Button>
          ) : null}
        </>
      )}
    </FollowUpFrame>
  );
}

/** "Takipte" when its own read failed (another window is shown below): the reason and a retry. */
export function FollowUpListError({ message, onRetry, days = HISTORY_DEFAULT_DAYS }: { message: string; onRetry: () => void; days?: number }) {
  const { t } = useForkTranslation();
  const headingId = useId();
  return (
    <FollowUpFrame headingId={headingId} days={days}>
      <div role="alert" className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-destructive">
          {t("decisionCenter.followUp.loadError")}
          {message ? ` ${message}` : ""}
        </p>
        <Button type="button" variant="outline" size="sm" className="h-11 self-start sm:h-8" onClick={onRetry}>
          {t("common.retry")}
        </Button>
      </div>
    </FollowUpFrame>
  );
}

function FollowUpFrame({ headingId, days, children }: { headingId: string; days: number; children: ReactNode }) {
  const { t } = useForkTranslation();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="text-base font-semibold text-foreground">
          {t("decisionCenter.followUp.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("decisionCenter.followUp.intro", { days })}</p>
      </div>
      {children}
    </section>
  );
}
