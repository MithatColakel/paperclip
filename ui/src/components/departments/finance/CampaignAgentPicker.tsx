import { useId } from "react";
import { useQuery } from "@tanstack/react-query";
import type { BusinessFinanceSettings } from "@paperclipai/shared";
import { NativeSelect } from "@/components/ui/select";
import { agentsApi } from "../../../api/agents";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { ErrorNote } from "./FinanceBits";
import { financeErrorText } from "./finance-errors";

/**
 * Fork (finance campaign chat, owner 2026-12-03): "Kampanya sorumlusu" of Finans › Ayarlar: the agent people talk to in
 * Getiri's campaign panel, whose knowledge keeps their advice. Empty = the lead agent of the room that decides
 * marketing. It edits the page's form: the choice is saved with the page's "Kaydet". The line under it names the agent
 * in effect now (from the saved settings).
 */
export function CampaignAgentPicker({
  companyId,
  value,
  onChange,
  settings,
}: {
  companyId: string;
  value: string | null;
  onChange: (agentId: string | null) => void;
  settings: BusinessFinanceSettings;
}) {
  const { t } = useForkTranslation();
  const titleId = useId();
  const selectId = useId();
  const agentsQuery = useQuery({ queryKey: queryKeys.agents.list(companyId), queryFn: () => agentsApi.list(companyId) });
  const agents = (agentsQuery.data ?? [])
    .filter((agent) => agent.status !== "terminated")
    .sort((a, b) => a.name.localeCompare(b.name, "tr") || a.id.localeCompare(b.id));
  const current = settings.campaignAgent;

  return (
    <div className="flex flex-col gap-3" data-finance-campaign-agent="">
      <div className="flex flex-col gap-1">
        <h3 id={titleId} className="text-sm font-semibold text-foreground">
          {t("financeSettings.campaignAgent.title")}
        </h3>
        <p className="text-(length:--text-compact) leading-relaxed text-muted-foreground">{t("financeSettings.campaignAgent.intro")}</p>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={selectId} className="text-(length:--text-compact) font-medium text-foreground">
          {t("financeSettings.campaignAgent.label")}
        </label>
        <NativeSelect
          id={selectId}
          value={value ?? ""}
          className="h-9 max-w-md"
          onChange={(event) => onChange(event.target.value || null)}
          data-finance-campaign-agent-select=""
        >
          <option value="">{agentsQuery.isLoading ? t("financeSettings.campaignAgent.loading") : t("financeSettings.campaignAgent.none")}</option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.title ? `${agent.name} · ${agent.title}` : agent.name}
            </option>
          ))}
        </NativeSelect>
      </div>
      <p className="text-xs text-muted-foreground" data-finance-campaign-agent-current="">
        {current
          ? t("financeSettings.campaignAgent.current", {
              name: current.name,
              source:
                current.source === "setting"
                  ? t("financeSettings.campaignAgent.sourceSetting")
                  : t("financeSettings.campaignAgent.sourceRoom", { room: current.roomName ?? "" }),
            })
          : t("financeSettings.campaignAgent.noAgent")}
        {current?.status === "paused" ? ` ${t("financeSettings.campaignAgent.paused")}` : ""}
      </p>
      {agentsQuery.isError ? <ErrorNote>{financeErrorText(agentsQuery.error, t)}</ErrorNote> : null}
    </div>
  );
}
