import type { Agent, DepartmentSummary } from "@paperclipai/shared";
import { AGENT_ROLES } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { useForkTranslation } from "../../../i18n";
// Fork (chat lane, plan §7.13): a chat action on each agent row.
import { ChatWithAgentButton } from "../chat/ChatWithAgentButton";
import { useChatEntryAccess } from "../chat/chat-entry";
import { AgentBadge, AgentStatusDot } from "./RoomVisuals";
import { agentHref, roomAgentsWithLead, type AgentDisplayStatus } from "./room-helpers";

interface RoomAgentsTableProps {
  room: Pick<DepartmentSummary, "agents" | "leadAgent">;
  agentsById: ReadonlyMap<string, Agent>;
  statusOf: (agent: { id: string; status: string }) => AgentDisplayStatus;
}

const STATUS_ORDER: Record<AgentDisplayStatus, number> = {
  running: 0,
  error: 1,
  pending_approval: 2,
  idle: 3,
  paused: 4,
  terminated: 5,
};

/** Ajanlar: every agent of the room with its role and status, the room lead first. */
export function RoomAgentsTable({ room, agentsById, statusOf }: RoomAgentsTableProps) {
  const { t } = useForkTranslation();
  // The chat column shows only for people who may use direct chat.
  const chatEntry = useChatEntryAccess();
  const leadId = room.leadAgent?.id ?? null;
  const rows = roomAgentsWithLead(room)
    .map((agent) => ({ agent, status: statusOf(agent), full: agentsById.get(agent.id) }))
    .sort(
      (a, b) =>
        (a.agent.id === leadId ? 0 : 1) - (b.agent.id === leadId ? 0 : 1)
        || STATUS_ORDER[a.status] - STATUS_ORDER[b.status]
        || a.agent.name.localeCompare(b.agent.name),
    );

  const roleOf = (row: (typeof rows)[number]) => {
    const title = row.agent.title ?? row.full?.title ?? null;
    if (title) return title;
    const role = row.full?.role;
    return role && (AGENT_ROLES as readonly string[]).includes(role) ? t(`rooms.agentRoles.${role}`) : "—";
  };

  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground">
        {t("rooms.agents.empty")}
      </p>
    );
  }

  return (
    <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full min-w-md text-left text-sm">
        <caption className="sr-only">{t("rooms.agents.title")}</caption>
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">{t("rooms.agents.name")}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">{t("rooms.agents.role")}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">{t("rooms.agents.status")}</th>
            {chatEntry.visible ? (
              // Below md the chat action sits in the agent's cell, where it is on screen without scrolling.
              <th scope="col" className="hidden px-4 py-2.5 font-medium md:table-cell">
                <span className="sr-only">{t("chat.button.short")}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.agent.id} className="border-t border-border first:border-t-0">
              <td className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    to={agentHref(row.agent, row.full?.urlKey)}
                    className="inline-flex min-h-8 items-center gap-2 font-medium text-foreground hover:underline"
                  >
                    <AgentBadge name={row.agent.name} />
                    <span>{row.agent.name}</span>
                  </Link>
                  {row.agent.id === leadId ? (
                    <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-foreground">
                      {t("rooms.agents.lead")}
                    </span>
                  ) : null}
                  {chatEntry.visible ? (
                    <span data-testid="room-agent-chat-phone" className="inline-flex md:hidden">
                      <ChatWithAgentButton agent={row.agent} variant="ghost" size="icon-sm" className="size-11" />
                    </span>
                  ) : null}
                </div>
              </td>
              <td className="px-4 py-3 text-muted-foreground">{roleOf(row)}</td>
              <td className="px-4 py-3">
                <span className="inline-flex items-center gap-2 text-foreground">
                  <AgentStatusDot status={row.status} />
                  {t(`rooms.agentStatus.${row.status}`)}
                </span>
              </td>
              {chatEntry.visible ? (
                <td className="hidden px-2 py-1 text-right md:table-cell">
                  <ChatWithAgentButton agent={row.agent} variant="ghost" size="icon-sm" />
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
