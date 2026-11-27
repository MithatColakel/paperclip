import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MessagesSquare } from "lucide-react";
import { Link } from "@/lib/router";
import { agentsApi } from "../../../api/agents";
import { creativeKeys } from "../../../api/creative";
import { issuesApi } from "../../../api/issues";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { Avatar } from "./CreativeChips";
import { formatDateTime, latestAgentMessages } from "./creative-model";

/** Agent messages shown in place; the rest are read in the task. */
const SHOWN_MESSAGES = 5;
/** How many of the task's newest comments are read to find them. */
const COMMENTS_READ = 50;

interface CreativeAgentMessagesProps {
  companyId: string;
  issueId: string;
  /** Agent messages on the task (the server's count). */
  total: number;
  issueHref: string;
}

/**
 * "Ajan konuşmaları": folded by default. Opening it reads the task's newest
 * comments through the task's own API (its access rules and redaction) and
 * shows the latest agent messages; the whole thread stays in the task.
 */
export function CreativeAgentMessages({ companyId, issueId, total, issueHref }: CreativeAgentMessagesProps) {
  const { t, i18n } = useForkTranslation();
  const [open, setOpen] = useState(false);
  const commentsQuery = useQuery({
    queryKey: creativeKeys.agentMessages(issueId),
    queryFn: () => issuesApi.listComments(issueId, { order: "desc", limit: COMMENTS_READ }),
    enabled: open && total > 0,
  });
  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    enabled: open && total > 0 && Boolean(companyId),
  });
  const agentNames = useMemo(
    () => new Map((agentsQuery.data ?? []).map((agent) => [agent.id, agent.name])),
    [agentsQuery.data],
  );
  const messages = useMemo(
    () => latestAgentMessages(commentsQuery.data ?? [], SHOWN_MESSAGES),
    [commentsQuery.data],
  );
  const more = Math.max(0, total - messages.length);

  return (
    <details
      className="border-t border-border pt-3 text-sm"
      onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="inline-flex min-h-9 cursor-pointer items-center gap-2 font-medium text-foreground">
        <MessagesSquare className="size-4" aria-hidden="true" />
        {t("creative.item.agents.summary", { total })}
      </summary>
      <div className="mt-2 flex flex-col gap-3 rounded-lg bg-muted p-3 text-sm">
        <p className="text-muted-foreground">{t("creative.item.agents.text")}</p>
        {total === 0 ? null : commentsQuery.isLoading ? (
          <p className="text-muted-foreground">{t("creative.item.agents.loading")}</p>
        ) : commentsQuery.isError ? (
          <p role="alert" className="text-destructive">
            {t("creative.item.agents.loadError")}
          </p>
        ) : messages.length === 0 ? (
          <p className="text-muted-foreground">{t("creative.item.agents.empty")}</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {messages.map((message) => {
              const name = agentNames.get(message.agentId) ?? t("creative.item.agents.unknownAgent");
              return (
                <li key={message.id} className="flex gap-2.5">
                  <Avatar name={name} kind="agent" />
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium text-foreground">{name}</span>
                      <time dateTime={message.createdAt} className="text-xs text-muted-foreground">
                        {formatDateTime(message.createdAt, i18n.language)}
                      </time>
                    </span>
                    <p className="line-clamp-4 whitespace-pre-line break-words leading-relaxed text-foreground">
                      {message.body}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        <Link to={issueHref} className="self-start font-medium text-foreground underline-offset-4 hover:underline">
          {more > 0 ? t("creative.item.agents.more", { count: more }) : t("creative.item.agents.open")}
        </Link>
      </div>
    </details>
  );
}
