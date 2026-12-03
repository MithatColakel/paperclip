import { useId, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Agent, DepartmentSummary } from "@paperclipai/shared";
import { AGENT_ROLES } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { NativeSelect } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { roomsApi } from "../../../api/rooms";
import { useToastActions } from "../../../context/ToastContext";
import { useForkTranslation } from "../../../i18n";
// Fork (chat lane, plan §7.13): a chat action on each agent row.
import { ChatWithAgentButton } from "../chat/ChatWithAgentButton";
import { useChatEntryAccess } from "../chat/chat-entry";
import { AgentBadge, AgentStatusDot } from "./RoomVisuals";
import {
  agentHref,
  managerChoices,
  managerErrorKey,
  roomAgentTree,
  type AgentDisplayStatus,
  type ManagerChoice,
} from "./room-helpers";

type TreeRoom = Pick<DepartmentSummary, "id" | "agents" | "leadAgent" | "leadAgentId">;

interface RoomAgentsTableProps {
  room: TreeRoom;
  agentsById: ReadonlyMap<string, Agent>;
  statusOf: (agent: { id: string; status: string }) => AgentDisplayStatus;
  /**
   * Fork (owner decision 2026-12-03): the company's active rooms, for the room lead's choices (another room's
   * lead) and the names of managers outside this room. Defaults to this room alone.
   */
  rooms?: ReadonlyArray<Pick<DepartmentSummary, "id" | "name" | "leadAgentId" | "leadAgent">>;
  /** The viewer may change who the room's agents report to (an owner or admin, or the room's Responsible person). */
  canEdit?: boolean;
}

/** Indentation of a tree level (Tailwind spacing scale; deeper levels share the last step). */
const DEPTH_INDENT = ["", "pl-6", "pl-12", "pl-16", "pl-20"] as const;

/** The "no manager" option's value (a select needs a string). */
const NOBODY = "";

/** An agent choice's text: its name, with the other room it leads when it comes from one. */
function choiceName(choice: ManagerChoice & { id: string }): string {
  const name = choice.name ?? choice.id;
  return choice.roomName ? `${name} · ${choice.roomName}` : name;
}

/**
 * Ajanlar: the room's agents as a tree by who they report to, the room lead on top, with each agent's role and
 * status. Fork (owner decision 2026-12-03): the tree lives in the room, so people who may change the room set
 * "Kime bağlı" here (an agent of this room; for the lead, another room's lead or nobody); others read it.
 */
export function RoomAgentsTable({ room, agentsById, statusOf, rooms, canEdit = false }: RoomAgentsTableProps) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const { pushToast } = useToastActions();
  const hintId = useId();
  // The chat column shows only for people who may use direct chat.
  const chatEntry = useChatEntryAccess();
  const leadId = room.leadAgentId ?? room.leadAgent?.id ?? null;
  const allRooms = rooms ?? [];
  const collator = useMemo(() => new Intl.Collator(i18n.language === "tr" ? "tr-TR" : "en-US"), [i18n.language]);
  const rows = useMemo(() => roomAgentTree(room, collator), [collator, room]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const nameOf = (agentId: string): string => {
    const inRoom = room.agents.find((agent) => agent.id === agentId) ?? (room.leadAgent?.id === agentId ? room.leadAgent : null);
    if (inRoom) return inRoom.name;
    const lead = allRooms.find((entry) => entry.leadAgentId === agentId)?.leadAgent;
    return lead?.name ?? agentsById.get(agentId)?.name ?? agentId;
  };

  const setManager = useMutation({
    mutationFn: (input: { agentId: string; reportsTo: string | null }) =>
      roomsApi.setAgentManager(room.id, input.agentId, input.reportsTo),
    onSuccess: async (_summary, input) => {
      setErrors((current) => {
        const next = { ...current };
        delete next[input.agentId];
        return next;
      });
      pushToast({
        title: input.reportsTo
          ? t("rooms.agents.managerSaved", { name: nameOf(input.agentId), manager: nameOf(input.reportsTo) })
          : t("rooms.agents.managerCleared", { name: nameOf(input.agentId) }),
        tone: "success",
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["departments"] }),
        queryClient.invalidateQueries({ queryKey: ["agents"] }),
      ]);
    },
    onError: (error, input) => {
      const key = managerErrorKey(error);
      const message = error instanceof Error ? error.message : "";
      setErrors((current) => ({ ...current, [input.agentId]: t(`rooms.agents.managerErrors.${key}`, { message }) }));
    },
  });

  const roleOf = (agent: { id: string; title: string | null }) => {
    const full = agentsById.get(agent.id);
    const title = agent.title ?? full?.title ?? null;
    if (title) return title;
    const role = full?.role;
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
    <div className="flex flex-col gap-2">
      <p id={hintId} className="max-w-3xl text-sm text-muted-foreground">
        {t("rooms.agents.treeHint")}
      </p>
      <div className="relative overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-md text-left text-sm" aria-describedby={hintId}>
          <caption className="sr-only">{t("rooms.agents.title")}</caption>
          <thead className="border-b border-border text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">{t("rooms.agents.name")}</th>
              <th scope="col" className="px-4 py-2.5 font-medium">{t("rooms.agents.manager")}</th>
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
            {rows.map((row) => {
              const { agent } = row;
              const full = agentsById.get(agent.id);
              const status = statusOf(agent);
              const isLead = agent.id === leadId;
              const choices = canEdit ? managerChoices(room, agent.id, allRooms) : [];
              const current = row.managerId ?? NOBODY;
              // The select shows the current manager even when the rule would not offer it (outside the room).
              const currentListed = choices.some((choice) => (choice.id ?? NOBODY) === current);
              const selectId = `${hintId}-manager-${agent.id}`;
              const errorId = `${selectId}-error`;
              const error = errors[agent.id];
              const pending = setManager.isPending && setManager.variables?.agentId === agent.id;
              return (
                <tr key={agent.id} data-agent-row={agent.id} className="border-t border-border align-top first:border-t-0">
                  <td className="px-4 py-3">
                    <div className={cn("flex flex-wrap items-center gap-2", DEPTH_INDENT[Math.min(row.depth, DEPTH_INDENT.length - 1)])}>
                      {/* The tree mark stays on the agent's line, also when a narrow column wraps the row. */}
                      <span className="inline-flex min-w-0 items-center gap-2">
                        {row.depth > 0 ? (
                          <span aria-hidden="true" className="text-muted-foreground">
                            └
                          </span>
                        ) : null}
                        <Link
                          to={agentHref(agent, full?.urlKey)}
                          className="inline-flex min-h-8 items-center gap-2 font-medium text-foreground hover:underline"
                        >
                          <AgentBadge name={agent.name} />
                          <span>{agent.name}</span>
                        </Link>
                      </span>
                      {isLead ? (
                        <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs text-foreground">
                          {t("rooms.agents.lead")}
                        </span>
                      ) : null}
                      {chatEntry.visible ? (
                        <span data-testid="room-agent-chat-phone" className="inline-flex md:hidden">
                          <ChatWithAgentButton agent={agent} variant="ghost" size="icon-sm" className="size-11" />
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {canEdit ? (
                      <div className="flex flex-col gap-1">
                        <NativeSelect
                          id={selectId}
                          className="min-h-11 w-full sm:min-h-9 sm:w-56"
                          value={current}
                          disabled={pending}
                          aria-label={t("rooms.agents.managerLabel", { name: agent.name })}
                          aria-invalid={error || row.managerOutside || row.managerMissing ? true : undefined}
                          aria-describedby={error ? errorId : undefined}
                          onChange={(event) => {
                            const value = event.target.value;
                            setManager.mutate({ agentId: agent.id, reportsTo: value === NOBODY ? null : value });
                          }}
                        >
                          {!currentListed ? (
                            <option value={current} disabled>
                              {current === NOBODY
                                ? t("rooms.agents.nobody")
                                : t("rooms.agents.otherRoomManager", { name: nameOf(current) })}
                            </option>
                          ) : null}
                          {choices.map((choice) => (
                            <option key={choice.id ?? NOBODY} value={choice.id ?? NOBODY}>
                              {choice.id === null ? t("rooms.agents.nobody") : choiceName({ ...choice, id: choice.id })}
                            </option>
                          ))}
                        </NativeSelect>
                        {pending ? <span className="text-xs text-muted-foreground">{t("rooms.agents.saving")}</span> : null}
                        {error ? (
                          <span id={errorId} role="alert" className="text-xs text-destructive">
                            {error}
                          </span>
                        ) : row.managerOutside && row.managerId ? (
                          <span className="text-xs text-destructive">
                            {t("rooms.agents.outsideManager", { name: nameOf(row.managerId) })}
                          </span>
                        ) : row.managerMissing ? (
                          <span className="text-xs text-destructive">{t("rooms.agents.noManager")}</span>
                        ) : null}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1">
                        <span className="text-foreground">
                          {row.managerId ? nameOf(row.managerId) : t("rooms.agents.nobody")}
                        </span>
                        {row.managerOutside && row.managerId ? (
                          <span className="text-xs text-destructive">
                            {t("rooms.agents.outsideManager", { name: nameOf(row.managerId) })}
                          </span>
                        ) : row.managerMissing ? (
                          <span className="text-xs text-destructive">{t("rooms.agents.noManager")}</span>
                        ) : null}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{roleOf(agent)}</td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-2 text-foreground">
                      <AgentStatusDot status={status} />
                      {t(`rooms.agentStatus.${status}`)}
                    </span>
                  </td>
                  {chatEntry.visible ? (
                    <td className="hidden px-2 py-1 text-right md:table-cell">
                      <ChatWithAgentButton agent={agent} variant="ghost" size="icon-sm" />
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
