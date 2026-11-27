import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MessageSquare } from "lucide-react";
import type { Agent } from "@paperclipai/shared";
import { Link, useNavigate } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { agentChatsApi } from "../../../api/agentChats";
import { agentsApi } from "../../../api/agents";
import { issuesApi } from "../../../api/issues";
import { useForkTranslation } from "../../../i18n";
import { queryKeys } from "../../../lib/queryKeys";
import { agentRouteRef, cn } from "../../../lib/utils";
import { chatEntryAvailability, resolveCoordinatorAgent, useChatEntryAccess } from "./chat-entry";

interface AskCoordinatorCardProps {
  className?: string;
  /**
   * The typed question, when the page keeps it (Building mounts the card in one of two places by width,
   * so a resize across the breakpoint does not lose it). Without these the card keeps its own.
   */
  draft?: string;
  onDraftChange?: (text: string) => void;
}

/**
 * Fork (chat lane, plan §7.13): Building's "ask the coordinator" card. The
 * question goes into the person's chat with the coordinator (the strategy
 * room's lead, else the only project manager) and the page moves to that chat,
 * where the answer arrives. Renders nothing unless the viewer may use direct
 * chat (`chat-entry.ts`); when only the instance's Agent Chat flag is off, an
 * owner or admin sees why instead.
 */
export function AskCoordinatorCard(props: AskCoordinatorCardProps) {
  const access = useChatEntryAccess();
  if (access.chatOffHint) return <AskCoordinatorChatOff className={props.className} />;
  if (!access.visible || !access.companyId) return null;
  return <AskCoordinatorCardReady {...props} companyId={access.companyId} rooms={access.rooms} />;
}

/** For the owner or an admin: Agent Chat is off on this instance, so nobody can ask from here. */
function AskCoordinatorChatOff({ className }: { className?: string }) {
  const { t } = useForkTranslation();
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      data-testid="ask-coordinator-chat-off"
      className={cn("flex flex-col gap-2 rounded-xl border border-border bg-card p-4", className)}
    >
      <h2 id={titleId} className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <MessageSquare aria-hidden="true" className="size-4 text-muted-foreground" />
        {t("chat.ask.titlePm")}
      </h2>
      <p className="text-xs leading-relaxed text-muted-foreground">{t("chat.ask.chatOff")}</p>
    </section>
  );
}

function AskCoordinatorCardReady({
  companyId,
  rooms,
  className,
  draft,
  onDraftChange,
}: AskCoordinatorCardProps & { companyId: string; rooms: ReturnType<typeof useChatEntryAccess>["rooms"] }) {
  const { t } = useForkTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const titleId = useId();
  const fieldId = useId();
  const hintId = useId();
  const [ownText, setOwnText] = useState("");
  const text = draft ?? ownText;
  const setText = (value: string) => {
    if (onDraftChange) onDraftChange(value);
    else setOwnText(value);
  };
  const [error, setError] = useState<string | null>(null);
  // A retry of the same text reuses its request id, so the server keeps one message.
  const lastRequest = useRef<{ body: string; clientRequestId: string } | null>(null);
  const agents = useQuery({ queryKey: queryKeys.agents.list(companyId), queryFn: () => agentsApi.list(companyId) });

  const ask = useMutation({
    mutationFn: async ({ agent, body }: { agent: Agent; body: string }) => {
      const chat = await agentChatsApi.ensure(companyId, agent.id);
      const request = lastRequest.current?.body === body
        ? lastRequest.current
        : { body, clientRequestId: crypto.randomUUID() };
      lastRequest.current = request;
      await issuesApi.addComment(chat.id, body, undefined, undefined, undefined, request.clientRequestId);
      return { agent, chat };
    },
    onSuccess: async ({ agent, chat }) => {
      lastRequest.current = null;
      setText("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["agent-chats", companyId] }),
        queryClient.invalidateQueries({ queryKey: ["agent-chat", companyId] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.issues.detail(chat.id) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.issues.comments(chat.id) }),
      ]);
      navigate(`/chats/${encodeURIComponent(agentRouteRef(agent))}`);
    },
    onError: (failure) => {
      setError(failure instanceof Error && failure.message ? failure.message : null);
    },
  });

  if (!agents.data) return null;
  const coordinator = resolveCoordinatorAgent(rooms, agents.data);
  const availability = chatEntryAvailability(coordinator);

  const allChats = (
    <Link
      to="/chats"
      className="inline-flex min-h-11 items-center text-sm font-medium text-foreground underline-offset-4 hover:underline sm:min-h-9"
    >
      {t("chat.ask.allChats")}
    </Link>
  );

  if (!coordinator || availability === "hidden") {
    return <div className={cn("rounded-xl border border-border bg-card px-4 py-2", className)}>{allChats}</div>;
  }

  const blocked = availability === "paused" || availability === "pendingApproval";
  const body = text.trim();
  const canSend = !blocked && body.length > 0 && !ask.isPending;
  const title = coordinator.role === "pm" ? t("chat.ask.titlePm") : t("chat.ask.titleAgent", { name: coordinator.name });

  function submit() {
    if (!coordinator || !canSend) return;
    setError(null);
    ask.mutate({ agent: coordinator, body });
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    submit();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <section
      aria-labelledby={titleId}
      data-testid="ask-coordinator"
      className={cn("flex flex-col gap-3 rounded-xl border border-border bg-card p-4", className)}
    >
      <h2 id={titleId} className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <MessageSquare aria-hidden="true" className="size-4 text-muted-foreground" />
        {title}
      </h2>
      <form className="flex flex-col gap-2" onSubmit={onSubmit}>
        <label htmlFor={fieldId} className="sr-only">
          {t("chat.ask.fieldLabel")}
        </label>
        <Textarea
          id={fieldId}
          value={text}
          rows={3}
          disabled={blocked || ask.isPending}
          placeholder={t("chat.ask.placeholder")}
          aria-describedby={hintId}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <p id={hintId} className="text-xs leading-relaxed text-muted-foreground">
          {blocked ? (
            t(`chat.ask.${availability}`)
          ) : (
            <>
              {t("chat.ask.hint")}
              {/* The keyboard shortcut only where a keyboard is likely: not at phone width. */}
              <span data-testid="ask-coordinator-shortcut" className="hidden sm:inline">
                {` ${t("chat.ask.shortcut")}`}
              </span>
            </>
          )}
        </p>
        {ask.isError ? (
          <div role="alert" className="flex flex-col gap-0.5 text-sm text-destructive">
            <span>{t("chat.ask.error")}</span>
            {error ? <span className="wrap-anywhere text-xs">{error}</span> : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {allChats}
          <Button type="submit" size="sm" disabled={!canSend} className="min-h-11 sm:min-h-9">
            {ask.isPending ? t("chat.ask.sending") : t("chat.ask.send")}
          </Button>
        </div>
      </form>
    </section>
  );
}
