import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Agent } from "@paperclipai/shared";
import { agentsApi } from "../../../api/agents";
import { authApi } from "../../../api/auth";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { AttentionInteractionResolver } from "../../AttentionInteractionResolver";
import type { ForkInteractionLabelKey, ForkInteractionView } from "./interaction-fork-view";

/**
 * How a question ended after Paperclip's controls stored the person's choice:
 * accepted ("Onaylandı"), rejected ("Reddedildi"), cancelled ("İptal edildi",
 * "Cancel question") or answered (a reply, item verdicts, anything else).
 */
export type InteractionAnswerOutcome = "approved" | "rejected" | "answered" | "cancelled";

/**
 * The outcome of the question's stored status, or null while it still waits
 * (item verdicts given for some items only keep the question open).
 */
export function interactionAnswerOutcome(status: string | null | undefined): InteractionAnswerOutcome | null {
  switch (status) {
    case "pending":
      return null;
    case "accepted":
      return "approved";
    case "rejected":
      return "rejected";
    case "cancelled":
      return "cancelled";
    default:
      return "answered";
  }
}

interface DecisionInteractionAnswerProps {
  companyId: string;
  issueId: string;
  interactionId: string;
  /** After the controls stored a choice: how the question ended, or null when it still waits. */
  onResolved: (outcome: InteractionAnswerOutcome | null) => void;
}

/** The i18n key of a control word of Paperclip's answer controls (`decisionCenter.interaction.*`). */
export function interactionLabelKey(key: ForkInteractionLabelKey): string {
  return `decisionCenter.interaction.${key}`;
}

/**
 * Paperclip's own answer controls for a question, item verdicts, test steps or
 * task suggestions, inside the decision card (fork, UI tour B1). The session
 * and the agents list are shared, cached reads: the controls name agents and
 * say "you" for the person answering. The controls put the stored question in
 * the task's question list before they report back, so its status says how it
 * ended (a cancelled question is not "answered"). They show compact (no header
 * of their own: the card above asks the question) and in the viewer's
 * language, and a cancel reaches the card as "cancelled" on its own path.
 */
export function DecisionInteractionAnswer({ companyId, issueId, interactionId, onResolved }: DecisionInteractionAnswerProps) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const { data: session } = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
  });
  const { data: agents } = useQuery({
    queryKey: queryKeys.agents.list(companyId),
    queryFn: () => agentsApi.list(companyId),
    enabled: Boolean(companyId),
  });
  const agentMap = useMemo(() => {
    const map = new Map<string, Agent>();
    for (const agent of agents ?? []) map.set(agent.id, agent);
    return map;
  }, [agents]);
  const currentUserId = session?.user?.id ?? session?.session?.userId ?? null;

  const handleResolved = useCallback(() => {
    const interactions = queryClient.getQueryData<Array<{ id: string; status?: string | null }>>(
      queryKeys.issues.interactions(issueId),
    );
    const stored = interactions?.find((entry) => entry.id === interactionId);
    onResolved(interactionAnswerOutcome(stored?.status));
  }, [interactionId, issueId, onResolved, queryClient]);

  const forkView = useMemo<ForkInteractionView>(
    () => ({
      compact: true,
      label: (key, values) => {
        // A word the fork files lack comes back as its key: then Paperclip's English stays.
        const fullKey = interactionLabelKey(key);
        const word = t(fullKey, values);
        return word === fullKey ? null : word;
      },
      onCancelled: () => onResolved("cancelled"),
    }),
    // `i18n.language`: the words follow a language switch.
    [i18n.language, onResolved, t],
  );

  return (
    <AttentionInteractionResolver
      companyId={companyId}
      issueId={issueId}
      interactionId={interactionId}
      agentMap={agentMap}
      currentUserId={currentUserId}
      onResolved={handleResolved}
      forkView={forkView}
    />
  );
}
