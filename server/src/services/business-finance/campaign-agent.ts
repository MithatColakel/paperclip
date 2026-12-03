/**
 * Fork (finance campaign chat, owner 2026-12-03): the agent people talk to about an ad campaign ("Kampanya sorumlusu":
 * "kim bu bölümden sorumluysa, kim bu alanda yetkiliyse bununla doğrudan … chat yapabilmemiz lazım").
 *
 * The one in effect is the agent chosen in Finans › Ayarlar (`business_finance_settings.campaign_agent_id`), else the
 * lead agent of the live room that decides `marketing` (the room routing reads the same category), else none. A
 * terminated agent is never in effect. The agent in effect reads Finance as an authorized agent does
 * (`resolveFinanceViewer`), so it can read the numbers of the campaign it talks about.
 */
import { and, eq, isNull } from "drizzle-orm";
import { agents, departmentDecisionCategories, departments } from "@paperclipai/db";
import type { BusinessCampaignAgentView } from "@paperclipai/shared";
import type { BusinessFinanceSettingsRow } from "./access.js";
import type { FinanceDbExecutor } from "./sources.js";

async function liveAgent(executor: FinanceDbExecutor, companyId: string, agentId: string) {
  const [agent] = await executor
    .select({ id: agents.id, name: agents.name, status: agents.status })
    .from(agents)
    .where(and(eq(agents.companyId, companyId), eq(agents.id, agentId)));
  return agent && agent.status !== "terminated" ? agent : null;
}

/** The lead agent of the live room that decides `marketing`, with the room's name; null without one. */
async function marketingRoomLead(executor: FinanceDbExecutor, companyId: string) {
  const [room] = await executor
    .select({ name: departments.name, leadAgentId: departments.leadAgentId })
    .from(departmentDecisionCategories)
    .innerJoin(departments, eq(departments.id, departmentDecisionCategories.departmentId))
    .where(
      and(
        eq(departmentDecisionCategories.companyId, companyId),
        eq(departmentDecisionCategories.category, "marketing"),
        isNull(departments.archivedAt),
      ),
    )
    .limit(1);
  return room?.leadAgentId ? { leadAgentId: room.leadAgentId, roomName: room.name } : null;
}

/** The campaign agent in effect for a company (see the file comment); null when there is none. */
export async function resolveBusinessCampaignAgent(
  executor: FinanceDbExecutor,
  companyId: string,
  settings: Pick<BusinessFinanceSettingsRow, "campaignAgentId"> | null,
): Promise<BusinessCampaignAgentView | null> {
  if (settings?.campaignAgentId) {
    const agent = await liveAgent(executor, companyId, settings.campaignAgentId);
    if (agent) return { ...agent, source: "setting", roomName: null };
  }
  const room = await marketingRoomLead(executor, companyId);
  if (!room) return null;
  const lead = await liveAgent(executor, companyId, room.leadAgentId);
  return lead ? { ...lead, source: "marketing_room_lead", roomName: room.roomName } : null;
}

/** Whether `agentId` is the company's campaign agent in effect (it then reads Finance as an authorized agent). */
export async function isBusinessCampaignAgent(
  executor: FinanceDbExecutor,
  companyId: string,
  settings: Pick<BusinessFinanceSettingsRow, "campaignAgentId"> | null,
  agentId: string,
): Promise<boolean> {
  const agent = await resolveBusinessCampaignAgent(executor, companyId, settings);
  return agent !== null && agent.id === agentId;
}
