import type { RequestCardSummary } from "@paperclipai/shared";
import { AlertTriangle, CalendarDays, ListChecks, Paperclip as TrelloIcon } from "lucide-react";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../i18n";
import { formatDay, initialsOf, requestPath, waitingLine } from "./request-model";

/** One request on the board (fork, Talepler): opens the request's page. */
export function RequestCard({ card }: { card: RequestCardSummary }) {
  const { t, i18n } = useForkTranslation();
  const waiting = waitingLine(card, t);
  const due = formatDay(card.dueOn, i18n.language);
  const requester = card.requester.name ?? t("requests.card.unknownPerson");
  return (
    <Link
      to={requestPath(card.id)}
      data-slot="request-card"
      className={cn(
        "flex flex-col gap-2 rounded-lg border bg-card p-3 text-left shadow-sm transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        waiting?.mine ? "border-primary" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {card.priority === "critical" || card.priority === "high" ? (
          <span className="rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
            {t(`requests.priority.${card.priority}`)}
          </span>
        ) : null}
        {card.project ? (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{card.project.name}</span>
        ) : null}
        {card.stalled ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-medium text-destructive">
            <AlertTriangle className="size-3" aria-hidden="true" />
            {t("requests.card.stalled")}
          </span>
        ) : null}
      </div>
      <span className="break-words text-sm font-medium leading-snug text-foreground">{card.title}</span>
      {waiting ? (
        <span
          className={cn(
            "self-start rounded-md px-2 py-0.5 text-xs font-medium",
            waiting.mine ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
          )}
        >
          {waiting.text}
        </span>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5" title={t("requests.card.by", { name: requester })}>
          <span
            aria-hidden="true"
            className="flex size-5 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground"
          >
            {initialsOf(card.requester.name)}
          </span>
          <span className="sr-only">{t("requests.card.by", { name: requester })}</span>
          <span aria-hidden="true">{requester}</span>
        </span>
        {card.progress.total > 0 ? (
          <span className="inline-flex items-center gap-1">
            <ListChecks className="size-3.5" aria-hidden="true" />
            {t("requests.card.progress", { done: card.progress.done, total: card.progress.total })}
          </span>
        ) : null}
        {due ? (
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="size-3.5" aria-hidden="true" />
            {t("requests.card.due", { date: due })}
          </span>
        ) : null}
        {card.source === "trello_import" ? <TrelloIcon className="size-3.5" aria-label={t("requests.detail.sourceTrello")} /> : null}
      </div>
    </Link>
  );
}
