import { BadgeCheck, ChevronRight } from "lucide-react";
import type { DecisionCenterResponse } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { useForkTranslation } from "../../../i18n";
import { formatDeadline } from "../../../components/departments/DecisionCenterCard";
import { RoomChip } from "../../../components/departments/RoomChip";
import { decisionDetailPath } from "../../../components/departments/decisions/decision-list-model";
import { SectionError } from "../../../components/departments/rooms/SectionError";
import {
  decisionsArrivedToday,
  decisionsByRoom,
  sortDecisionsByUrgency,
  urgentDecisionCount,
} from "../../../components/departments/rooms/room-helpers";

const SHOWN_DECISIONS = 3;

interface DecisionSummaryProps {
  data: DecisionCenterResponse | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  now: Date;
  /** The company has no rooms (UI tour A3): no "by room" line, since every decision goes to the owners. */
  roomless?: boolean;
}

/**
 * "Bugün sana N karar düştü": the decisions that came to me today, and every
 * one still waiting for me, the urgent ones first. Each row opens its own
 * decision page; "Kararlarıma git" opens the whole list.
 */
export function DecisionSummary({ data, isLoading, error, onRetry, now, roomless = false }: DecisionSummaryProps) {
  const { t, i18n } = useForkTranslation();
  // Nothing loaded and the request failed: the count is unknown, so say nothing about it.
  const failed = Boolean(error) && !data;
  const items = data?.items ?? [];
  const count = data?.counts.mine ?? items.length;
  const today = decisionsArrivedToday(items, now);
  const title =
    count === 0
      ? t("building.summary.titleNone")
      : today > 0
        ? t("building.summary.title", { count: today })
        : t("building.summary.titleWaiting", { count });
  const urgent = urgentDecisionCount(items);
  const shown = sortDecisionsByUrgency(items).slice(0, SHOWN_DECISIONS);
  const hidden = Math.max(0, count - shown.length);
  const rooms = roomless ? [] : decisionsByRoom(items);

  return (
    <section
      aria-label={t("building.summary.label")}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
          >
            <BadgeCheck className="size-5" />
          </span>
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="text-base font-semibold text-foreground">
              {isLoading ? t("common.loading") : failed ? t("building.summary.titleUnavailable") : title}
            </h2>
            {!isLoading && !failed ? (
              count > 0 ? (
                <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                  {today > 0 && count > today ? <span>{t("building.summary.totalWaiting", { count })}</span> : null}
                  {urgent > 0 ? (
                    <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
                      {t("building.summary.urgent", { count: urgent })}
                    </span>
                  ) : null}
                  {rooms.length > 0 ? <span>{t("building.summary.byRoom")}</span> : null}
                  {rooms.map((room) => (
                    <RoomChip
                      key={room.key ?? "unrouted"}
                      name={room.name ?? t("decisionCenter.unrouted")}
                      color={room.color}
                      suffix={String(room.count)}
                    />
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{t("building.summary.noneText")}</p>
              )
            ) : null}
          </div>
        </div>
        <Button asChild size="lg" className="min-h-11">
          <Link to="/decision-center">
            {t("building.summary.open")}
            {!failed && count > 0 ? <span className="font-semibold">{count}</span> : null}
          </Link>
        </Button>
      </div>

      {error ? <SectionError title={t("decisionCenter.loadError")} error={error} onRetry={onRetry} /> : null}

      {shown.length > 0 ? (
        <ul className="flex flex-col">
          {shown.map((item) => {
            const question = item.card?.question ?? item.title ?? item.summary ?? item.issue?.title ?? "";
            const overdue = item.deadlineAt ? new Date(item.deadlineAt).getTime() < now.getTime() : false;
            return (
              <li key={`${item.subjectKind}:${item.subjectId}`} className="border-t border-border first:border-t-0">
                <Link
                  to={decisionDetailPath(item)}
                  className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm text-foreground hover:underline"
                >
                  {item.urgency === "urgent" ? (
                    <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
                      {t("common.urgent")}
                    </span>
                  ) : null}
                  <span className="min-w-0 flex-1 basis-64 font-medium wrap-anywhere">{question}</span>
                  {item.createdByAgent ? (
                    <span className="text-xs text-muted-foreground">
                      {t("decisionCenter.preparedBy", { agent: item.createdByAgent.name })}
                    </span>
                  ) : null}
                  {item.deadlineAt ? (
                    <span className={overdue ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
                      {overdue
                        ? t("decisionCenter.overdue")
                        : t("decisionCenter.deadline", { time: formatDeadline(item.deadlineAt, i18n.language, now) })}
                    </span>
                  ) : null}
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}

      {hidden > 0 ? (
        <Link to="/decision-center" className="self-start text-sm font-medium text-foreground underline-offset-4 hover:underline">
          {t("building.summary.more", { count: hidden })}
        </Link>
      ) : null}
    </section>
  );
}
