import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, Check, Loader2, Send } from "lucide-react";
import type { AgentKnowledgeEntry, BusinessCampaignChatView, IssueComment } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { agentKnowledgeApi } from "../../../api/agentKnowledge";
import { businessFinanceApi } from "../../../api/business-finance";
import { issuesApi } from "../../../api/issues";
import { MarkdownBody } from "../../MarkdownBody";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { ErrorNote, ToneBox } from "./FinanceBits";
import { FINANCE_SETTINGS_PATH } from "./finance-model";
import { financeErrorText } from "./finance-errors";

/** The panel's own cache entry for the thread's messages (the task page keeps its own, paged one). */
const commentsKey = (issueId: string) => [...queryKeys.issues.comments(issueId), "campaign-panel"] as const;

/** A person's message (not the agent's, not a system line). */
function isPersonMessage(comment: IssueComment): boolean {
  return Boolean(comment.authorUserId) && !comment.authorAgentId && !comment.deletedAt;
}

/**
 * Fork (finance campaign chat, owner 2026-12-03): the campaign panel's chat with the campaign agent about this one
 * campaign ("sadece o kampanyayla ilgili ajanla chat yapabilmemiz lazım"). It is the person's Agent Chat conversation
 * with topic `business_campaign:<id>` (opened on the first message), so the agent answers with the answer-first
 * contract and gets the campaign's context on every turn. "Hafızaya da ekle" saves the message to the agent's knowledge
 * at once; each earlier message of the person can be saved later with "Hafızaya ekle". The agent also saves lasting
 * advice itself. A paused agent, no agent or Agent Chat switched off keep the box closed and say why.
 */
export function CampaignChat({
  companyId,
  campaignId,
  owner,
  knowledgeEntries,
  canWriteKnowledge,
}: {
  companyId: string;
  campaignId: string;
  /** Owners get the link to Finans › Ayarlar when no agent is in effect. */
  owner: boolean;
  /** This campaign's knowledge entries (to mark the messages already saved). */
  knowledgeEntries: readonly AgentKnowledgeEntry[];
  canWriteKnowledge: boolean;
}) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const titleId = useId();
  const inputId = useId();
  const rememberId = useId();
  const [text, setText] = useState("");
  const [remember, setRemember] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const lastRequest = useRef<{ body: string; clientRequestId: string } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const chatQuery = useQuery({
    queryKey: queryKeys.businessFinance.campaignChat(companyId, campaignId),
    queryFn: () => businessFinanceApi.campaignChat(companyId, campaignId),
    // While the agent writes, the thread's state changes within seconds; otherwise a slow poll is enough.
    refetchInterval: (query) => ((query.state.data as BusinessCampaignChatView | undefined)?.issue?.conversationState === "active" ? 4000 : 20000),
  });
  const chat = chatQuery.data;
  const issueId = chat?.issue?.id ?? null;
  const agentName = chat?.agent?.name ?? "";
  const working = chat?.issue?.conversationState === "active";

  const commentsQuery = useQuery({
    queryKey: commentsKey(issueId ?? "none"),
    queryFn: () => issuesApi.listComments(issueId as string, { order: "asc", limit: 200 }),
    enabled: Boolean(issueId),
    refetchInterval: working ? 4000 : 20000,
  });
  const comments = useMemo(() => (commentsQuery.data ?? []).filter((comment) => !comment.deletedAt), [commentsQuery.data]);
  const savedCommentIds = useMemo(
    () => new Set(knowledgeEntries.map((entry) => entry.sourceCommentId).filter((id): id is string => Boolean(id))),
    [knowledgeEntries],
  );

  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [comments.length, working]);

  const invalidate = (id: string | null) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.businessFinance.campaignChat(companyId, campaignId) }),
      id ? queryClient.invalidateQueries({ queryKey: commentsKey(id) }) : Promise.resolve(),
      chat?.agent ? queryClient.invalidateQueries({ queryKey: queryKeys.agents.knowledgeAll(chat.agent.id) }) : Promise.resolve(),
    ]);

  const remember1 = useMutation({
    mutationFn: async ({ body, issue, commentId }: { body: string; issue: string; commentId: string }) => {
      if (!chat?.agent) return null;
      return agentKnowledgeApi.create(chat.agent.id, {
        body: body.slice(0, 1000),
        subjectKind: "business_campaign",
        subjectId: campaignId,
        sourceIssueId: issue,
        sourceCommentId: commentId,
      });
    },
    onSuccess: async () => {
      await invalidate(issueId);
    },
    onError: (failure) => setNotice(t("financeReturns.panel.chat.rememberError", { reason: financeErrorText(failure, t) })),
  });

  const send = useMutation({
    mutationFn: async (body: string) => {
      const opened = chat?.issue ? chat : await businessFinanceApi.openCampaignChat(companyId, campaignId);
      if (!opened.issue) throw new Error(opened.blocked ?? "no_issue");
      // A retry of the same text reuses its request id, so the server keeps one message.
      const request = lastRequest.current?.body === body ? lastRequest.current : { body, clientRequestId: crypto.randomUUID() };
      lastRequest.current = request;
      const comment = await issuesApi.addComment(opened.issue.id, body, undefined, undefined, undefined, request.clientRequestId);
      return { issueId: opened.issue.id, comment };
    },
    onMutate: () => setNotice(null),
    onSuccess: async ({ issueId: id, comment }, body) => {
      lastRequest.current = null;
      setText("");
      if (remember && canWriteKnowledge && comment?.id) {
        remember1.mutate({ body, issue: id, commentId: comment.id });
      }
      await invalidate(id);
    },
  });

  const blocked = chat?.blocked ?? null;
  const closed = blocked !== null;
  const trimmed = text.trim();

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-3" data-finance-campaign-chat="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeReturns.panel.chat.title")}
          {chat?.agent ? <span className="font-normal text-muted-foreground"> · {t("financeReturns.panel.chat.with", { name: agentName })}</span> : null}
        </h3>
        {chat?.agent ? (
          <span className="text-xs text-muted-foreground" data-finance-chat-agent-source={chat.agent.source}>
            {chat.agent.source === "setting"
              ? t("financeReturns.panel.chat.source.setting")
              : t("financeReturns.panel.chat.source.marketing_room_lead", { room: chat.agent.roomName ?? "" })}
          </span>
        ) : null}
      </div>

      {chatQuery.isLoading && !chat ? (
        <p role="status" className="text-(length:--text-compact) text-muted-foreground">{t("financeReturns.panel.chat.loading")}</p>
      ) : !chat ? (
        <div className="flex flex-wrap items-center gap-2">
          <ErrorNote>{t("financeReturns.panel.chat.loadError", { reason: financeErrorText(chatQuery.error, t) })}</ErrorNote>
          <Button type="button" variant="outline" size="sm" onClick={() => void chatQuery.refetch()}>
            {t("finance.common.retry")}
          </Button>
        </div>
      ) : (
        <>
          {blocked ? (
            <ToneBox tone="warn" role="note" className="flex flex-col gap-2 px-4 py-3" data-finance-chat-blocked={blocked}>
              <span className="text-(length:--text-compact) leading-relaxed text-foreground">
                {t(`financeReturns.panel.chat.blocked.${blocked}`, { name: agentName })}
              </span>
              {blocked === "no_agent" && owner ? (
                <Link to={FINANCE_SETTINGS_PATH} className="self-start text-(length:--text-compact) font-medium underline underline-offset-4">
                  {t("financeReturns.panel.chat.openSettings")}
                </Link>
              ) : null}
              {(blocked === "agent_paused" || blocked === "agent_not_ready") && chat.agent ? (
                <Link to={`/agents/${encodeURIComponent(chat.agent.id)}`} className="self-start text-(length:--text-compact) font-medium underline underline-offset-4">
                  {t("financeReturns.panel.chat.openAgent")}
                </Link>
              ) : null}
            </ToneBox>
          ) : null}

          <div
            ref={listRef}
            className="flex h-96 flex-col gap-3 overflow-y-auto rounded-xl border border-border bg-card p-3"
            aria-live="polite"
            data-finance-chat-messages=""
          >
            {comments.length === 0 && !working ? (
              <p className="m-auto max-w-xs text-center text-(length:--text-compact) leading-relaxed text-muted-foreground">
                {chat.agent ? t("financeReturns.panel.chat.empty", { name: agentName }) : null}
              </p>
            ) : null}
            {comments.map((comment) => {
              const mine = isPersonMessage(comment);
              const saved = savedCommentIds.has(comment.id);
              return (
                <div key={comment.id} className={cn("flex flex-col gap-1", mine ? "items-end" : "items-start")} data-finance-chat-message={mine ? "person" : "agent"}>
                  <span className="text-xs text-muted-foreground">{mine ? t("financeReturns.panel.chat.you") : agentName}</span>
                  <div className={cn("max-w-(--pct-85) rounded-xl px-3 py-2 text-sm", mine ? "bg-muted text-foreground" : "border border-border bg-background text-foreground")}>
                    {mine ? <span className="whitespace-pre-wrap">{comment.body}</span> : <MarkdownBody>{comment.body}</MarkdownBody>}
                  </div>
                  {mine && canWriteKnowledge && chat.agent ? (
                    saved ? (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-finance-chat-saved={comment.id}>
                        <Check aria-hidden="true" className="size-3" />
                        {t("financeReturns.panel.chat.addedToMemory")}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                        disabled={remember1.isPending}
                        onClick={() => issueId && remember1.mutate({ body: comment.body, issue: issueId, commentId: comment.id })}
                        data-finance-chat-remember={comment.id}
                      >
                        <Brain aria-hidden="true" className="size-3" />
                        {t("financeReturns.panel.chat.addToMemory")}
                      </button>
                    )
                  ) : null}
                </div>
              );
            })}
            {working ? (
              <span role="status" className="inline-flex items-center gap-2 text-xs text-muted-foreground" data-finance-chat-working="">
                <Loader2 aria-hidden="true" className="size-3 animate-spin" />
                {t("financeReturns.panel.chat.working", { name: agentName })}
              </span>
            ) : null}
          </div>

          {send.isError ? <ErrorNote>{t("financeReturns.panel.chat.sendError", { reason: financeErrorText(send.error, t) })}</ErrorNote> : null}
          {notice ? <ErrorNote>{notice}</ErrorNote> : null}

          <form
            className="flex flex-col gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (trimmed && !closed && !send.isPending) send.mutate(trimmed);
            }}
          >
            <label htmlFor={inputId} className="sr-only">
              {t("financeReturns.panel.chat.placeholder")}
            </label>
            <Textarea
              id={inputId}
              value={text}
              disabled={closed}
              placeholder={t("financeReturns.panel.chat.placeholder")}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && trimmed && !closed && !send.isPending) {
                  event.preventDefault();
                  send.mutate(trimmed);
                }
              }}
              className="min-h-20"
              data-finance-chat-input=""
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              {canWriteKnowledge ? (
                <label htmlFor={rememberId} className="inline-flex items-center gap-2 text-xs text-foreground" title={t("financeReturns.panel.chat.rememberHint")}>
                  <Checkbox id={rememberId} checked={remember} disabled={closed} onCheckedChange={(value) => setRemember(value === true)} />
                  {t("financeReturns.panel.chat.remember")}
                </label>
              ) : (
                <span />
              )}
              <Button type="submit" size="sm" disabled={closed || !trimmed || send.isPending} data-finance-chat-send="">
                {send.isPending ? <Loader2 aria-hidden="true" className="animate-spin" /> : <Send aria-hidden="true" />}
                {send.isPending ? t("financeReturns.panel.chat.sending") : t("financeReturns.panel.chat.send")}
              </Button>
            </div>
          </form>
          {chat.issue ? (
            <Link to={`/issues/${encodeURIComponent(chat.issue.identifier ?? chat.issue.id)}`} className="self-start text-xs text-muted-foreground underline underline-offset-4">
              {t("financeReturns.panel.chat.openFull")}
            </Link>
          ) : null}
        </>
      )}
    </section>
  );
}
