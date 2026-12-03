import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { GitCommitVertical, Hammer, Scale, X } from "lucide-react";
import {
  DEFAULT_DESIGN_PROPOSAL_INTENT,
  DESIGN_PROPOSAL_INTENTS,
  type DesignProposalIntent,
  type DesignRevision,
  type DesignScreenActivityEntry,
  type DesignScreenComment,
} from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { creativeKeys } from "../../../api/creative";
import { designScreenKeys, designScreensApi } from "../../../api/designScreens";
import { useForkTranslation } from "../../../i18n";
import { Avatar, ToneChip } from "../creative/CreativeChips";
import { VERDICT_TONE, formatDateTime, pinPercent } from "../creative/creative-model";
import { AgentRunState } from "./AgentRunState";
import { chatTimeline, designErrorText, designIntentKey, revisionLabelParts } from "./design-model";

interface DesignChatProps {
  screenId: string;
  comments: DesignScreenComment[];
  /** Newest first, as the screen's detail lists them. */
  revisions: DesignRevision[];
  /** The decisions and build tasks of every proposal of the screen (approved and closed ones too). */
  activity?: readonly DesignScreenActivityEntry[];
  /**
   * The open proposal's task and who works on it; null when no proposal is open.
   * Fork (design fix): `intent` is what the open proposal is for (null: made before intents).
   */
  openProposal: { issueId: string; assigneeName: string | null; intent?: DesignProposalIntent | null } | null;
  designerName: string | null;
  /** A retired screen takes no message (the server answers 409 `design_screen_retired`). */
  retired?: boolean;
  baselineVersionLabel: string | null;
  /** The revision on show: a message is about it. */
  selectedRevision: DesignRevision | null;
  draftPin: { x: number; y: number } | null;
  onClearPin: () => void;
  draft: string;
  onDraftChange: (value: string) => void;
  /** Owners and admins: a missing designer links to the roles. */
  onOpenRoles?: () => void;
}

/**
 * A screen's chat: one timeline of messages, revisions and decisions, and a
 * box that writes to the screen (the message goes to the open proposal, or
 * opens one for the designer, who wakes at once).
 */
export function DesignChat({
  screenId,
  comments,
  revisions,
  activity,
  openProposal,
  designerName,
  retired = false,
  baselineVersionLabel,
  selectedRevision,
  draftPin,
  onClearPin,
  draft,
  onDraftChange,
  onOpenRoles,
}: DesignChatProps) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const [sent, setSent] = useState(false);
  const [aboutRevision, setAboutRevision] = useState(true);
  // Fork (design fix): what a message that opens a proposal is for; a message joining an open one keeps its intent.
  const [intent, setIntent] = useState<DesignProposalIntent>(DEFAULT_DESIGN_PROPOSAL_INTENT);
  // A newly picked revision is what the next message is about.
  useEffect(() => {
    setAboutRevision(true);
  }, [selectedRevision?.key]);
  // A point marked on the picture makes the message about that picture again.
  useEffect(() => {
    if (draftPin) setAboutRevision(true);
  }, [draftPin]);

  const timeline = useMemo(() => chatTimeline({ comments, revisions, activity }), [comments, revisions, activity]);
  const revisionByVersion = useMemo(
    () => new Map(revisions.filter((revision) => revision.versionId).map((revision) => [revision.versionId!, revision])),
    [revisions],
  );
  /** A decided version by its proposal and number, so a decision line names it as the revision list does. */
  const revisionOfDecision = (proposalId: string | null, versionNumber: number | null) =>
    proposalId && versionNumber !== null
      ? revisions.find((revision) => revision.proposal?.id === proposalId && revision.versionNumber === versionNumber)
      : undefined;
  // A message goes to the open proposal (its assignee wakes, even when the product's designer changed since),
  // or opens one for the product's designer; a retired screen takes none.
  const canWrite = !retired && (Boolean(openProposal) || Boolean(designerName));
  const labelOf = (revision: DesignRevision) => {
    const parts = revisionLabelParts(revision, baselineVersionLabel);
    return t(parts.key, parts.values);
  };
  const target = selectedRevision?.kind === "version" && aboutRevision ? selectedRevision : null;
  const openIntentKey = designIntentKey(openProposal?.intent);
  // A point is only sent with the revision it was marked on, so the designer knows which picture it means.
  const pin = target ? draftPin : null;

  const send = useMutation({
    mutationFn: () =>
      designScreensApi.comment(screenId, {
        body: draft.trim(),
        versionId: target?.versionId ?? null,
        pinX: pin?.x ?? null,
        pinY: pin?.y ?? null,
        // Only a message that opens a proposal says what it is for.
        ...(openProposal ? {} : { intent }),
      }),
    onSuccess: async () => {
      onDraftChange("");
      onClearPin();
      setSent(true);
      setIntent(DEFAULT_DESIGN_PROPOSAL_INTENT);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: designScreenKeys.all }),
        queryClient.invalidateQueries({ queryKey: creativeKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["departments"] }),
      ]);
    },
  });
  const failure = send.isError ? designErrorText(send.error) : null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (draft.trim().length === 0 || !canWrite) return;
    setSent(false);
    send.mutate();
  };

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
      aria-labelledby="design-chat-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="design-chat-title" className="text-base font-semibold text-foreground">
          {t("designs.chat.title")}
        </h2>
        {openProposal ? (
          <AgentRunState
            issueId={openProposal.issueId}
            agentName={openProposal.assigneeName ?? designerName}
            // The designer's run ended: read its reply, a new revision or a decision without a reload.
            onWorkEnded={() => {
              void queryClient.invalidateQueries({ queryKey: designScreenKeys.all });
              void queryClient.invalidateQueries({ queryKey: creativeKeys.all });
            }}
          />
        ) : null}
      </div>

      {timeline.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("designs.chat.empty")}</p>
      ) : (
        <ol className="flex flex-col">
          {timeline.map((entry) => {
            const time = formatDateTime(entry.at, i18n.language);
            if (entry.kind === "message") {
              const { comment } = entry;
              const about = comment.versionId ? revisionByVersion.get(comment.versionId) : undefined;
              const chips = [
                about ? labelOf(about) : null,
                comment.pinX !== null && comment.pinY !== null
                  ? t("designs.chat.point", { x: pinPercent(comment.pinX), y: pinPercent(comment.pinY) })
                  : null,
              ].filter((chip): chip is string => Boolean(chip));
              return (
                <li key={entry.key} className="flex gap-3 border-t border-border py-3 first:border-t-0">
                  <Avatar name={comment.author.name} kind={comment.author.kind} />
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-foreground">
                        {comment.author.name ?? t("designs.chat.unknownAuthor")}
                      </span>
                      <span className="text-muted-foreground">{time}</span>
                      {chips.map((chip) => (
                        <span key={chip} className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">
                          {chip}
                        </span>
                      ))}
                    </div>
                    <p className="whitespace-pre-line break-words text-sm leading-relaxed text-foreground">{comment.body}</p>
                  </div>
                </li>
              );
            }
            const icon =
              entry.kind === "revision" ? GitCommitVertical : entry.kind === "decision" ? Scale : Hammer;
            const Icon = icon;
            let text: string;
            if (entry.kind === "revision") text = t("designs.chat.revisionEvent", { label: labelOf(entry.revision) });
            else if (entry.kind === "decision") {
              const decided = revisionOfDecision(entry.proposalId, entry.versionNumber);
              text = t("designs.chat.decisionEvent", {
                label: decided ? labelOf(decided) : entry.versionNumber ? `v${entry.versionNumber}` : "—",
                outcome: t(`designs.chat.outcome.${entry.outcome}`),
              });
            } else text = t("designs.chat.buildEvent");
            return (
              <li key={entry.key} className="flex items-start gap-3 border-t border-border py-2 first:border-t-0">
                <span className="flex size-7 shrink-0 items-center justify-center text-muted-foreground">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <div className="flex min-w-0 flex-col gap-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-foreground">{text}</span>
                    <span className="text-muted-foreground">{time}</span>
                    {entry.kind === "revision" && entry.revision.verdict !== "none" ? (
                      <ToneChip tone={VERDICT_TONE[entry.revision.verdict]}>
                        {t(`designs.revisions.verdict.${entry.revision.verdict}`)}
                      </ToneChip>
                    ) : null}
                  </div>
                  {entry.kind === "revision" && entry.revision.note ? (
                    <p className="text-sm leading-snug text-foreground">{entry.revision.note}</p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      )}

      <form className="flex flex-col gap-2 border-t border-border pt-3" onSubmit={submit}>
        {/* Fork (design fix): a new proposal is a fix (default) or a design change; an open one shows which it is. */}
        {openProposal ? (
          openIntentKey ? (
            <p className="text-xs text-muted-foreground" data-testid="design-chat-open-intent">
              {t("designs.intent.open", { intent: t(openIntentKey) })}
            </p>
          ) : null
        ) : canWrite ? (
          <div className="flex flex-col gap-2">
            <p id="design-chat-intent-label" className="text-sm font-medium text-foreground">
              {t("designs.intent.label")}
            </p>
            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="design-chat-intent-label">
              {DESIGN_PROPOSAL_INTENTS.map((entry) => {
                const pressed = intent === entry;
                return (
                  <button
                    key={entry}
                    type="button"
                    aria-pressed={pressed}
                    aria-describedby="design-chat-intent-help"
                    onClick={() => setIntent(entry)}
                    className={cn(
                      "inline-flex min-h-11 items-center rounded-full border px-3 text-sm font-medium transition-colors md:min-h-9",
                      pressed ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-accent",
                    )}
                  >
                    {t(`designs.intent.${entry}`)}
                  </button>
                );
              })}
            </div>
            <p id="design-chat-intent-help" className="text-xs text-muted-foreground">
              {t(`designs.intent.${intent}Help`)}
            </p>
          </div>
        ) : null}
        <Label htmlFor="design-chat-body">{t("designs.chat.label")}</Label>
        <Textarea
          id="design-chat-body"
          rows={3}
          value={draft}
          maxLength={4000}
          placeholder={t("designs.chat.placeholder")}
          aria-describedby="design-chat-help"
          disabled={!canWrite}
          onChange={(event) => {
            onDraftChange(event.target.value);
            setSent(false);
          }}
        />
        <p id="design-chat-help" className="text-xs text-muted-foreground">
          {retired
            ? t("designs.chat.retired")
            : openProposal
              ? t("designs.chat.helper")
              : designerName
                ? t(intent === "fix" ? "designs.chat.noProposalHintFix" : "designs.chat.noProposalHintChange", {
                  name: designerName,
                })
                : t("designs.chat.noDesigner")}
        </p>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {target ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-foreground">
              {t("designs.chat.target", { label: labelOf(target) })}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-11 md:size-6"
                aria-label={t("designs.chat.removeTarget")}
                onClick={() => {
                  // Without a picture the message has no point on it either.
                  setAboutRevision(false);
                  onClearPin();
                }}
              >
                <X aria-hidden="true" />
              </Button>
            </span>
          ) : null}
          {pin ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-foreground" aria-live="polite">
              {t("designs.chat.point", { x: pinPercent(pin.x), y: pinPercent(pin.y) })}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="size-11 md:size-6"
                aria-label={t("designs.chat.removePin")}
                onClick={onClearPin}
              >
                <X aria-hidden="true" />
              </Button>
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {sent ? t("designs.chat.sent") : ""}
          </span>
          <Button type="submit" className="min-h-11" disabled={send.isPending || draft.trim().length === 0 || !canWrite}>
            {send.isPending ? t("designs.chat.sending") : t("designs.chat.send")}
          </Button>
        </div>
        {failure ? (
          <p role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
            {t(failure.key, failure.values)}
            {failure.rolesHint && onOpenRoles ? (
              <Button type="button" variant="link" className="h-auto p-0" onClick={onOpenRoles}>
                {t("designs.errors.rolesLink")}
              </Button>
            ) : null}
          </p>
        ) : null}
      </form>
    </section>
  );
}
