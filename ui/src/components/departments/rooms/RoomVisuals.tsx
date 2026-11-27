import type { ReactNode } from "react";
import type { DepartmentMemberSummary } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { agentCode, agentHref, personInitial, type AgentDisplayStatus } from "./room-helpers";

/** The room's own color as a dot (the color is room data, not a design value). */
export function RoomDot({ color, className }: { color: string | null; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("size-2.5 shrink-0 rounded-full bg-muted-foreground", className)}
      style={color ? { backgroundColor: color } : undefined}
    />
  );
}

/** A person's round initial. Decorative: the name is always written next to it. */
export function PersonAvatar({ name, className }: { name: string | null; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground",
        className,
      )}
    >
      {personInitial(name)}
    </span>
  );
}

/** An agent's square code badge. Decorative: the name is always written next to it. */
export function AgentBadge({ name, className }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-foreground",
        className,
      )}
    >
      {agentCode(name)}
    </span>
  );
}

const STATUS_DOT_CLASS: Record<AgentDisplayStatus, string> = {
  running: "bg-(--status-agent-running)",
  idle: "bg-(--status-agent-idle)",
  paused: "bg-(--status-agent-paused)",
  error: "bg-(--status-agent-error)",
  pending_approval: "bg-(--status-agent-paused)",
  terminated: "bg-muted-foreground",
};

export function AgentStatusDot({ status, className }: { status: AgentDisplayStatus; className?: string }) {
  return <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", STATUS_DOT_CLASS[status], className)} />;
}

/** An agent as a small chip: status dot and name, linking to the agent page. */
export function AgentChip({
  agent,
  status,
  urlKey,
}: {
  agent: { id: string; name: string };
  status: AgentDisplayStatus;
  urlKey?: string | null;
}) {
  const { t } = useForkTranslation();
  return (
    <Link
      to={agentHref(agent, urlKey)}
      className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
    >
      <AgentStatusDot status={status} />
      <span className="truncate">{agent.name}</span>
      <span className="sr-only">{`, ${t(`rooms.agentStatus.${status}`)}`}</span>
    </Link>
  );
}

/** A labelled group of people: initials plus names, or a fallback text when empty. */
export function PeopleGroup({
  label,
  people,
  emptyText,
  className,
}: {
  label: string;
  people: readonly DepartmentMemberSummary[];
  emptyText?: string;
  className?: string;
}) {
  if (people.length === 0 && !emptyText) return null;
  const names = people.map((person) => person.name ?? "—").join(", ");
  return (
    <div className={cn("flex min-w-0 flex-wrap items-center gap-2 text-sm", className)}>
      <span className="text-muted-foreground">{label}</span>
      {people.length > 0 ? (
        <>
          <span className="flex -space-x-1">
            {people.slice(0, 4).map((person) => (
              <PersonAvatar key={person.userId} name={person.name} className="ring-2 ring-card" />
            ))}
          </span>
          <span className="min-w-0 text-foreground">{names}</span>
        </>
      ) : (
        <span className="text-foreground">{emptyText}</span>
      )}
    </div>
  );
}

/** One number with its label, for room and building numbers. */
export function StatTile({
  label,
  value,
  note,
  tone = "default",
  children,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: "default" | "attention";
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-card p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span
        className={cn(
          "text-2xl font-semibold leading-tight",
          tone === "attention" ? "text-(--status-task-icon-todo)" : "text-foreground",
        )}
      >
        {value}
      </span>
      {note ? <span className="text-xs leading-relaxed text-muted-foreground">{note}</span> : null}
      {children}
    </div>
  );
}
