import { useId, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { History, Inbox } from "lucide-react";
import type { DecisionHistoryItem } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { departmentsApi } from "../../../api/departments";
import { useForkTranslation } from "../../../i18n";
import { EmptyState } from "../../EmptyState";
import { PageSkeleton } from "../../PageSkeleton";
import { ChatWithAgentButton } from "../chat/ChatWithAgentButton";
import { ToneChip } from "../creative/CreativeChips";
import { DECISION_ENDING_LABEL_KEYS, DECISION_ENDING_TONES } from "../DecisionCenterCard";
import { RoomChip } from "../RoomChip";
import { decisionDetailPath } from "./decision-list-model";
import {
  HISTORY_DAY_OPTIONS,
  HISTORY_DEFAULT_DAYS,
  HISTORY_REFETCH_MS,
  decisionHistoryKeys,
  followUpItems,
  formatAnsweredAt,
  historyQuestion,
  nextDecisionLabelKey,
  taskHref,
} from "./decision-history-model";
import { FollowUpList, FollowUpListError, FollowUpStatus } from "./FollowUpList";
// Fork (finance, decision 6): a finance decision that went to the company's owners names them.
import { financeHistoryForOwners } from "../finance/history-model";

interface DecisionHistoryProps {
  companyId: string;
  /** The window in days (one of HISTORY_DAY_OPTIONS). */
  days: number;
  onDaysChange: (days: number) => void;
}

function historyQueryOptions(companyId: string, days: number) {
  return {
    queryKey: decisionHistoryKeys.list(companyId, days),
    queryFn: () => departmentsApi.decisionHistory(companyId, days),
    enabled: Boolean(companyId),
    refetchInterval: HISTORY_REFETCH_MS,
  };
}

/**
 * "Verdiğim kararlar" (fork, UI tour B5): the decisions the person gave in the
 * window, newest first, each with what happened to its work since and a way to
 * the task and to the lead of the room doing it; "Takipte" above the list,
 * always from the default window (as the Building chip), whatever the tab's
 * window. Read-only; it refreshes every few minutes and after an answer.
 */
export function DecisionHistory({ companyId, days, onDaysChange }: DecisionHistoryProps) {
  const { t } = useForkTranslation();
  const selectId = useId();
  const historyQuery = useQuery(historyQueryOptions(companyId, days));
  // The same query (one read) when the tab shows the default window.
  const followUpQuery = useQuery(historyQueryOptions(companyId, HISTORY_DEFAULT_DAYS));
  const items = useMemo(() => historyQuery.data?.items ?? [], [historyQuery.data]);
  const followUps = useMemo(() => followUpItems(followUpQuery.data?.items ?? []), [followUpQuery.data]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">{t("decisionCenter.history.intro", { days })}</p>
        <div className="flex items-center gap-2">
          <label htmlFor={selectId} className="text-sm text-muted-foreground">
            {t("decisionCenter.history.daysLabel")}
          </label>
          <select
            id={selectId}
            value={days}
            onChange={(event) => onDaysChange(Number(event.target.value))}
            className="h-11 rounded-lg border border-border bg-background px-2.5 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9"
          >
            {HISTORY_DAY_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {t("decisionCenter.history.daysOption", { count: option })}
              </option>
            ))}
          </select>
        </div>
      </div>

      {historyQuery.isLoading ? <PageSkeleton /> : null}
      {historyQuery.isError ? (
        <EmptyState
          icon={Inbox}
          title={t("decisionCenter.history.loadError")}
          message={historyQuery.error instanceof Error ? historyQuery.error.message : ""}
          action={t("common.retry")}
          hideActionIcon
          onAction={() => void historyQuery.refetch()}
        />
      ) : null}

      {historyQuery.data ? (
        <>
          {followUpQuery.data ? (
            <FollowUpList items={followUps} summary={followUpQuery.data.summary} days={HISTORY_DEFAULT_DAYS} />
          ) : followUpQuery.isError ? (
            <FollowUpListError
              message={followUpQuery.error instanceof Error ? followUpQuery.error.message : ""}
              onRetry={() => void followUpQuery.refetch()}
              days={HISTORY_DEFAULT_DAYS}
            />
          ) : null}
          {items.length === 0 ? (
            <EmptyState
              icon={History}
              title={t("decisionCenter.history.emptyTitle")}
              message={t("decisionCenter.history.emptyText")}
            />
          ) : (
            <section aria-label={t("decisionCenter.history.listLabel")} className="rounded-xl border border-border bg-card px-4 sm:px-5">
              <ul className="flex flex-col divide-y divide-border">
                {items.map((item) => (
                  <DecisionHistoryRow key={`${item.subjectKind}:${item.subjectId}`} item={item} />
                ))}
              </ul>
              {historyQuery.data.truncated ? (
                <p className="border-t border-border py-3 text-xs text-muted-foreground">{t("decisionCenter.history.truncated")}</p>
              ) : null}
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}

/** One decision: when, the question (to its page), how it ended, the room, then what happened since. */
export function DecisionHistoryRow({ item }: { item: DecisionHistoryItem }) {
  const { t, i18n } = useForkTranslation();
  const question = historyQuestion(item, t);
  const people = [
    item.task?.assignee?.name ? t("decisionCenter.history.assignee", { name: item.task.assignee.name }) : null,
    // Whom "Oda yöneticisine sor" asks, also for people who may not chat.
    item.roomLead ? t("decisionCenter.history.roomLead", { name: item.roomLead.name }) : null,
  ].filter((entry): entry is string => Boolean(entry));
  return (
    <li className="flex flex-col gap-3 py-4 md:flex-row md:items-start md:justify-between md:gap-6">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <time dateTime={item.answeredAt}>{formatAnsweredAt(item.answeredAt, i18n.language, t)}</time>
          <ToneChip tone={DECISION_ENDING_TONES[item.outcome]} className="status-chip-strong font-semibold">
            {t(DECISION_ENDING_LABEL_KEYS[item.outcome])}
          </ToneChip>
          {item.room ? (
            <RoomChip
              name={item.room.name}
              color={item.room.color}
              suffix={item.category ? t(`categories.${item.category}`) : null}
            />
          ) : financeHistoryForOwners(item) ? (
            // Fork (finance, decision 6): a finance card routed to the company's owners, not "Odaya yönlenmemiş".
            <RoomChip
              name={t("financeHistory.card.owners")}
              color={null}
              suffix={item.category ? t(`categories.${item.category}`) : null}
            />
          ) : (
            <span className="rounded-full bg-muted px-2 py-0.5 font-medium">{t("decisionCenter.unrouted")}</span>
          )}
        </div>
        <Link
          to={decisionDetailPath(item)}
          className="text-base font-medium leading-snug text-foreground underline-offset-4 hover:underline"
        >
          {question}
        </Link>
        {item.note ? (
          <p className="text-sm text-muted-foreground">{t("decisionCenter.history.note", { note: item.note })}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("decisionCenter.history.afterwards")}</span>
          <FollowUpStatus item={item} />
        </div>
        {item.task ? (
          <p className="text-xs text-muted-foreground">
            {t("decisionCenter.history.task", {
              task: item.task.identifier ? `${item.task.identifier} · ${item.task.title}` : item.task.title,
            })}
            {people.map((entry) => ` · ${entry}`).join("")}
          </p>
        ) : people.length > 0 ? (
          <p className="text-xs text-muted-foreground">{people.join(" · ")}</p>
        ) : null}
        {item.nextDecision ? (
          <p className="text-xs text-muted-foreground">
            <Link
              to={decisionDetailPath(item.nextDecision)}
              className="font-medium text-foreground underline-offset-4 hover:underline"
            >
              {t(nextDecisionLabelKey(item), {
                question: item.nextDecision.question ?? t("decisionCenter.card.untitled"),
              })}
            </Link>
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {item.task ? (
          <Button asChild variant="outline" size="sm" className="h-11 sm:h-9">
            <Link to={taskHref(item.task)}>{t("decisionCenter.history.openTask")}</Link>
          </Button>
        ) : null}
        {item.roomLead ? (
          <ChatWithAgentButton
            agent={{ id: item.roomLead.id, name: item.roomLead.name }}
            label={t("decisionCenter.history.askLead")}
            variant="outline"
            size="sm"
            className="h-11 sm:h-9"
          />
        ) : null}
      </div>
    </li>
  );
}
