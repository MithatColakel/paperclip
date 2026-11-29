import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bot, Plus, X } from "lucide-react";
import type { Agent, BusinessFinanceSettings } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/select";
import { agentsApi } from "../../../api/agents";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";

/** `agentReaderIds` holds at most 20 agents (`businessFinanceSettingsUpdateSchema`). */
export const FINANCE_AGENT_READERS_MAX = 20;

/** The agents that can be added: the company's agents that are not terminated and not on the list yet, by name. */
export function addableReaderAgents<T extends Pick<Agent, "id" | "name" | "status">>(agents: readonly T[], selected: readonly string[]): T[] {
  const chosen = new Set(selected.map((id) => id.toLowerCase()));
  return agents
    .filter((agent) => agent.status !== "terminated" && !chosen.has(agent.id.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, "tr") || a.id.localeCompare(b.id));
}

/**
 * Fork (finance, phase 1b): "Yetkili ajanlar" of Finans › Ayarlar (doc §5.1 item 4, §6.2.2 `agentReaderIds`). The
 * agents listed here read budgets, write budget-request drafts and open overrun cards; P&L, ledger and sources stay
 * closed to every agent. It edits the page's form: the list is saved with the page's "Kaydet". A listed agent that was
 * terminated is marked, since the server refuses a list that holds one (422 `agent_not_in_company`).
 */
export function AgentReadersEditor({
  companyId,
  value,
  onChange,
  savedReaders,
}: {
  companyId: string;
  value: readonly string[];
  onChange: (ids: string[]) => void;
  savedReaders: BusinessFinanceSettings["agentReaders"];
}) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const selectId = useId();
  const [pick, setPick] = useState("");
  const agentsQuery = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
  });
  const agents = agentsQuery.data ?? [];
  const byId = useMemo(() => new Map(agents.map((agent) => [agent.id.toLowerCase(), agent])), [agents]);
  const savedById = useMemo(() => new Map(savedReaders.map((reader) => [reader.id.toLowerCase(), reader])), [savedReaders]);
  const addable = addableReaderAgents(agents, value);
  const full = value.length >= FINANCE_AGENT_READERS_MAX;

  const add = () => {
    if (!pick || full) return;
    onChange([...value, pick]);
    setPick("");
  };

  return (
    <div className="flex flex-col gap-3" data-finance-agent-readers="">
      <div className="flex flex-col gap-1">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeSettings.readers.title")}
        </h3>
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeSettings.readers.intro")}</p>
      </div>
      {value.length === 0 ? (
        <p className="text-(length:--text-compact) text-muted-foreground" data-finance-readers-empty="">
          {t("financeSettings.readers.empty")}
        </p>
      ) : (
        <ul aria-labelledby={titleId} className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {value.map((id) => {
            const agent = byId.get(id.toLowerCase());
            const saved = savedById.get(id.toLowerCase());
            const name = agent?.name ?? saved?.name ?? t("financeSettings.readers.unknown");
            const terminated = (agent?.status ?? saved?.status) === "terminated";
            return (
              <li key={id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-finance-reader={id}>
                <span className="flex min-w-0 items-center gap-2">
                  <Bot aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-sm font-medium text-foreground">{name}</span>
                    {terminated ? (
                      <span className="text-xs text-destructive">{t("financeSettings.readers.terminated")}</span>
                    ) : agent?.title ? (
                      <span className="text-xs text-muted-foreground">{agent.title}</span>
                    ) : null}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t("financeSettings.readers.removeLabel", { name })}
                  onClick={() => onChange(value.filter((other) => other !== id))}
                >
                  <X aria-hidden="true" />
                  {t("financeSettings.readers.remove")}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {agentsQuery.isError ? <ErrorNote>{financeErrorText(agentsQuery.error, t)}</ErrorNote> : null}
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1.5">
          <label htmlFor={selectId} className="text-(length:--text-compact) font-medium text-foreground">
            {t("financeSettings.readers.add")}
          </label>
          <NativeSelect
            id={selectId}
            value={pick}
            className="h-9"
            disabled={full || addable.length === 0}
            onChange={(event) => setPick(event.target.value)}
          >
            <option value="">
              {agentsQuery.isLoading
                ? t("financeSettings.readers.loading")
                : addable.length === 0
                  ? t("financeSettings.readers.noneToAdd")
                  : t("financeSettings.readers.choose")}
            </option>
            {addable.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.title ? `${agent.name} · ${agent.title}` : agent.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button type="button" variant="outline" onClick={add} disabled={!pick || full}>
          <Plus aria-hidden="true" />
          {t("financeSettings.readers.addButton")}
        </Button>
      </div>
      {full ? <p className="text-xs text-muted-foreground">{t("financeSettings.readers.full", { max: FINANCE_AGENT_READERS_MAX })}</p> : null}
    </div>
  );
}
