import type { AgentWorkAgent } from "@paperclipai/shared";
import type { AgentAvatarSize } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "../../../lib/utils";
import { agentHref } from "../../../pages/departments/agent-work/model";
import { AgentAvatar } from "../../AgentAvatar";

interface AgentNameProps {
  agent: Pick<AgentWorkAgent, "id" | "name" | "appearance">;
  size?: AgentAvatarSize;
  className?: string;
  nameClassName?: string;
  avatarClassName?: string;
}

/** The agent's avatar and name, linking to its page. */
export function AgentName({ agent, size = 32, className, nameClassName, avatarClassName }: AgentNameProps) {
  return (
    <span className={cn("flex min-w-0 items-center gap-2", className)}>
      <AgentAvatar
        agent={{ id: agent.id, name: agent.name, appearance: agent.appearance }}
        size={size}
        className={avatarClassName}
      />
      <Link
        to={agentHref(agent)}
        // The name may be cut short in narrow columns.
        title={agent.name}
        className={cn(
          "min-w-0 truncate text-sm font-semibold text-foreground underline-offset-4 hover:underline",
          nameClassName,
        )}
      >
        {agent.name}
      </Link>
    </span>
  );
}
