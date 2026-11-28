import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { agentsApi } from "../../../api/agents";
import { authApi } from "../../../api/auth";
import { useToastActions } from "../../../context/ToastContext";
import { useOpenAgentChat } from "../../../hooks/useAgentChatNavigation";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { cn } from "../../../lib/utils";
import { chatEntryAvailability, useChatEntryAccess } from "./chat-entry";

type ChatButtonSize = "default" | "sm" | "icon" | "icon-sm";

export interface ChatWithAgentButtonProps {
  /** The agent to talk to; its current status comes from the company's agent list. */
  agent: { id: string; name: string };
  variant?: "default" | "outline" | "ghost" | "secondary";
  /** `default` marks a primary action (44px tall on phones); the icon sizes show only the icon. */
  size?: ChatButtonSize;
  /**
   * The visible text; "Sohbet" by default. The accessible name always names the agent and starts
   * with a given label ("<label>: <agent>", or the label itself when it already names the agent).
   */
  label?: string;
  className?: string;
}

/**
 * Fork (chat lane, plan §7.13): opens the agent's chat (one per person and
 * agent, `POST /companies/:id/chats/:agentRef`) and goes to it. Renders
 * nothing unless the viewer may use direct chat (`chat-entry.ts`) and the
 * agent is known and not terminated.
 */
export function ChatWithAgentButton(props: ChatWithAgentButtonProps) {
  const access = useChatEntryAccess();
  if (!access.visible || !access.companyId) return null;
  return <ChatWithAgentButtonReady {...props} companyId={access.companyId} />;
}

function ChatWithAgentButtonReady({
  agent,
  companyId,
  variant = "outline",
  size = "sm",
  label,
  className,
}: ChatWithAgentButtonProps & { companyId: string }) {
  const { t } = useForkTranslation();
  const { pushToast } = useToastActions();
  const reasonId = useId();
  const [opening, setOpening] = useState(false);
  const session = useQuery({ queryKey: queryKeys.auth.session, queryFn: () => authApi.getSession() });
  const agents = useQuery({ queryKey: queryKeys.agents.list(companyId), queryFn: () => agentsApi.list(companyId) });
  const userId = session.data?.user?.id ?? session.data?.session?.userId ?? null;
  const openChat = useOpenAgentChat(companyId, userId);

  const full = agents.data?.find((candidate) => candidate.id === agent.id) ?? null;
  const availability = chatEntryAvailability(full);
  if (!session.isSuccess || !full || availability === "hidden") return null;

  const name = full.name;
  const iconOnly = size === "icon" || size === "icon-sm";
  // A visible label leads the accessible name (WCAG 2.5.3, label in name), so saying the text on the
  // button works with voice control; the name still says which agent ("Oda yöneticisine sor: <ad>").
  const accessibleName =
    !iconOnly && label
      ? label.includes(name)
        ? label
        : `${label}: ${name}`
      : t("chat.button.label", { name });
  const reason = availability === "paused"
    ? t("chat.button.paused", { name })
    : availability === "pendingApproval"
      ? t("chat.button.pendingApproval", { name })
      : null;

  async function open() {
    if (!full) return;
    setOpening(true);
    try {
      await openChat(full);
    } catch (error) {
      pushToast({
        title: t("chat.button.error"),
        body: error instanceof Error ? error.message : undefined,
        tone: "error",
      });
    } finally {
      setOpening(false);
    }
  }

  const button = (
    <Button
      type="button"
      variant={variant}
      size={size}
      disabled={reason !== null || opening}
      aria-label={accessibleName}
      aria-describedby={reason ? reasonId : undefined}
      aria-busy={opening || undefined}
      onClick={() => void open()}
      className={cn(size === "default" && "min-h-11 sm:min-h-10", className)}
    >
      <MessageSquare aria-hidden="true" />
      {iconOnly ? null : <span>{opening ? t("chat.button.opening") : label ?? t("chat.button.short")}</span>}
    </Button>
  );

  if (!reason) return button;
  // A disabled button gets no pointer events, so the reason lives on a focusable wrapper.
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex rounded-md">
            {button}
          </span>
        </TooltipTrigger>
        <TooltipContent>{reason}</TooltipContent>
      </Tooltip>
      <span id={reasonId} className="sr-only">
        {reason}
      </span>
    </TooltipProvider>
  );
}
