import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, Pin, PinOff, Trash2 } from "lucide-react";
import type { AgentKnowledgeEntry, AgentKnowledgeListResponse } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { agentKnowledgeApi } from "../../../api/agentKnowledge";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { ErrorNote } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";
import { useOverviewFormat } from "./overview-format";

type Scope = "campaign" | "all";

/**
 * Fork (agent knowledge, owner 2026-12-03): the campaign agent's knowledge in the campaign panel ("Bizim verdiğimiz
 * öğütler ve bilgilerin … onun bilgi memorisine eklenmesi gerekiyor"). This campaign's entries or all of them, pinned
 * first, with who saved each; people who may write add, edit, pin and remove entries. Every run of the agent reads
 * the active ones in its run brief.
 */
export function AgentKnowledgePanel({
  agent,
  campaignId,
  campaignName,
  scope,
  onScopeChange,
  list,
  loading,
  error,
}: {
  agent: { id: string; name: string };
  campaignId: string;
  campaignName: string;
  scope: Scope;
  onScopeChange: (scope: Scope) => void;
  list: AgentKnowledgeListResponse | undefined;
  loading: boolean;
  error: unknown;
}) {
  const { t } = useForkTranslation();
  const fmt = useOverviewFormat();
  const queryClient = useQueryClient();
  const titleId = useId();
  const inputId = useId();
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const canWrite = list?.canWrite === true;

  const invalidate = () => queryClient.invalidateQueries({ queryKey: queryKeys.agents.knowledgeAll(agent.id) });
  const create = useMutation({
    mutationFn: (body: string) => agentKnowledgeApi.create(agent.id, { body, subjectKind: "business_campaign", subjectId: campaignId }),
    onSuccess: async () => {
      setDraft("");
      setAdding(false);
      await invalidate();
    },
  });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: { body?: string; pinned?: boolean; archived?: boolean } }) => agentKnowledgeApi.update(id, patch),
    onSuccess: async () => {
      setEditing(null);
      await invalidate();
    },
  });
  const failure = create.error ?? update.error;

  const who = (entry: AgentKnowledgeEntry) =>
    entry.source === "agent"
      ? t("financeReturns.panel.memory.byAgent")
      : entry.createdByUserName
        ? t("financeReturns.panel.memory.byPerson", { name: entry.createdByUserName })
        : t("financeReturns.panel.memory.byPersonUnknown");
  const entries = list?.entries.filter((entry) => entry.archivedAt === null) ?? [];

  return (
    <section aria-labelledby={titleId} className="flex flex-col gap-2.5" data-finance-campaign-memory="">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeReturns.panel.memory.title")}
        </h3>
        <div role="group" aria-label={t("financeReturns.panel.memory.scope.label")} className="inline-flex rounded-full border border-border p-0.5">
          {(["campaign", "all"] as const).map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={scope === value}
              onClick={() => onScopeChange(value)}
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                scope === value ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
              )}
              data-finance-memory-scope={value}
            >
              {t(`financeReturns.panel.memory.scope.${value}`)}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t("financeReturns.panel.memory.sub", { name: agent.name })}</p>

      {loading && !list ? (
        <p role="status" className="text-xs text-muted-foreground">{t("financeReturns.panel.memory.loading")}</p>
      ) : !list ? (
        <ErrorNote>{t("financeReturns.panel.memory.loadError", { reason: financeErrorText(error, t) })}</ErrorNote>
      ) : (
        <>
          {entries.length === 0 ? (
            <p className="text-xs text-muted-foreground" data-finance-memory-empty="">
              {scope === "campaign" ? t("financeReturns.panel.memory.emptyCampaign") : t("financeReturns.panel.memory.empty")}
            </p>
          ) : (
            <ul className="flex flex-col gap-2" data-finance-memory-list="">
              {entries.map((entry) => (
                <li key={entry.id} className="flex flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2" data-finance-memory-entry={entry.id}>
                  {editing?.id === entry.id ? (
                    <form
                      className="flex flex-col gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const body = editing.body.trim();
                        if (body) update.mutate({ id: entry.id, patch: { body } });
                      }}
                    >
                      <Textarea value={editing.body} maxLength={1000} onChange={(event) => setEditing({ id: entry.id, body: event.target.value })} className="min-h-16 text-sm" />
                      <div className="flex justify-between gap-2">
                        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                          {t("financeReturns.panel.memory.cancel")}
                        </Button>
                        <Button type="submit" size="sm" disabled={!editing.body.trim() || update.isPending}>
                          {t("financeReturns.panel.memory.save")}
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <span className="whitespace-pre-wrap text-sm text-foreground">{entry.body}</span>
                  )}
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    {entry.pinned ? (
                      <span className="inline-flex items-center gap-1 font-medium text-foreground">
                        <Pin aria-hidden="true" className="size-3" />
                        {t("financeReturns.panel.memory.pinned")}
                      </span>
                    ) : null}
                    {entry.source === "agent" ? <Bot aria-hidden="true" className="size-3" /> : null}
                    <span>{who(entry)}</span>
                    <span>· {fmt.day(entry.createdAt.slice(0, 10))}</span>
                    {scope === "all" ? (
                      <span>
                        ·{" "}
                        {entry.subjectKind === "business_campaign"
                          ? t("financeReturns.panel.memory.campaign", { name: entry.subjectId === campaignId ? campaignName : (entry.subjectLabel ?? "") })
                          : t("financeReturns.panel.memory.general")}
                      </span>
                    ) : null}
                  </span>
                  {canWrite && editing?.id !== entry.id ? (
                    <span className="flex flex-wrap gap-1">
                      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setEditing({ id: entry.id, body: entry.body })}>
                        {t("financeReturns.panel.memory.edit")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        disabled={update.isPending}
                        onClick={() => update.mutate({ id: entry.id, patch: { pinned: !entry.pinned } })}
                      >
                        {entry.pinned ? <PinOff aria-hidden="true" className="size-3" /> : <Pin aria-hidden="true" className="size-3" />}
                        {entry.pinned ? t("financeReturns.panel.memory.unpin") : t("financeReturns.panel.memory.pin")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs text-destructive"
                        disabled={update.isPending}
                        onClick={() => update.mutate({ id: entry.id, patch: { archived: true } })}
                        data-finance-memory-archive={entry.id}
                      >
                        <Trash2 aria-hidden="true" className="size-3" />
                        {t("financeReturns.panel.memory.archive")}
                      </Button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <span className="text-xs text-muted-foreground" data-finance-memory-brief="">
            {list.inBriefCount < list.activeCount
              ? t("financeReturns.panel.memory.inBrief", { shown: list.inBriefCount, active: list.activeCount })
              : t("financeReturns.panel.memory.inBriefAll", { active: list.activeCount })}
          </span>
          {canWrite ? (
            adding ? (
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  const body = draft.trim();
                  if (body) create.mutate(body);
                }}
              >
                <label htmlFor={inputId} className="sr-only">
                  {t("financeReturns.panel.memory.addPlaceholder")}
                </label>
                <Textarea
                  id={inputId}
                  value={draft}
                  maxLength={1000}
                  placeholder={t("financeReturns.panel.memory.addPlaceholder")}
                  onChange={(event) => setDraft(event.target.value)}
                  className="min-h-16 text-sm"
                />
                <span className="text-xs text-muted-foreground">{t("financeReturns.panel.memory.noSecrets")}</span>
                <div className="flex justify-between gap-2">
                  <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>
                    {t("financeReturns.panel.memory.cancel")}
                  </Button>
                  <Button type="submit" size="sm" disabled={!draft.trim() || create.isPending} data-finance-memory-save="">
                    {t("financeReturns.panel.memory.save")}
                  </Button>
                </div>
              </form>
            ) : (
              <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setAdding(true)} data-finance-memory-add="">
                {t("financeReturns.panel.memory.add")}
              </Button>
            )
          ) : (
            <span className="text-xs text-muted-foreground">{t("financeReturns.panel.memory.noWrite")}</span>
          )}
          {failure ? <ErrorNote>{t("financeReturns.panel.memory.saveError", { reason: financeErrorText(failure, t) })}</ErrorNote> : null}
        </>
      )}
    </section>
  );
}
