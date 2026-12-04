import { useEffect, useMemo, useState, type FormEvent, type RefObject } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import type { CreativeComment, CreativeItemDetail, CreativeVersion, CreativeVersionMedia } from "@paperclipai/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { creativeApi, creativeKeys } from "../../../api/creative";
import { useForkTranslation } from "../../../i18n";
import { AgentRunState } from "../designs/AgentRunState";
import { CreativeAgentMessages } from "./CreativeAgentMessages";
import { Avatar } from "./CreativeChips";
import {
  formatDateTime,
  formatMediaTime,
  mediaKindOf,
  mediaName,
  numberedImagePins,
  numberedMediaPins,
  parseMediaTime,
  pinPercent,
} from "./creative-model";

interface CreativeCommentsProps {
  item: CreativeItemDetail;
  selectedVersion: CreativeVersion | null;
  /** Fork (creative sets): the picture of a set shown large; a new comment is about it. */
  selectedMedia?: CreativeVersionMedia | null;
  /** Fork (creative sets): shows a comment's picture (its version and picture). */
  onSelectMedia?: (versionId: string, mediaId: string) => void;
  issueHref: string;
  videoRef: RefObject<HTMLVideoElement | null>;
  draftPin: { x: number; y: number } | null;
  onClearPin: () => void;
  onSeek: (versionId: string, seconds: number) => void;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The piece's chat: people's messages pinned to a version and a moment or
 * point; a new one also reaches the agent doing the work through the task and
 * wakes it at once (its state shows next to the box).
 */
export function CreativeComments({
  item,
  selectedVersion,
  selectedMedia = null,
  onSelectMedia,
  issueHref,
  videoRef,
  draftPin,
  onClearPin,
  onSeek,
}: CreativeCommentsProps) {
  const { t, i18n } = useForkTranslation();
  const queryClient = useQueryClient();
  const [body, setBody] = useState("");
  const [moment, setMoment] = useState("");
  const [sent, setSent] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const versionNumbers = useMemo(
    () => new Map(item.versions.map((version) => [version.id, version.versionNumber])),
    [item.versions],
  );
  /** Pin numbers per version, as the image shows them. */
  const pinNumbers = useMemo(() => {
    const numbers = new Map<string, number>();
    for (const version of item.versions) {
      // Fork (creative sets): a set's pins are numbered per picture, as each picture shows them.
      if (version.media?.length) {
        for (const media of version.media) {
          for (const pin of numberedMediaPins(item.comments, media.id)) numbers.set(pin.comment.id, pin.number);
        }
        continue;
      }
      for (const pin of numberedImagePins(item.comments, version.id)) numbers.set(pin.comment.id, pin.number);
    }
    return numbers;
  }, [item.comments, item.versions]);
  /** Fork (creative sets): every picture of every set, to name a comment's picture. */
  const mediaById = useMemo(() => {
    const map = new Map<string, CreativeVersionMedia>();
    for (const version of item.versions) for (const media of version.media ?? []) map.set(media.id, media);
    return map;
  }, [item.versions]);

  const selectedKind = selectedMedia
    ? "image"
    : selectedVersion?.attachment
      ? mediaKindOf(selectedVersion.attachment.contentType)
      : null;
  const parsedMoment = parseMediaTime(moment);
  const momentInvalid = selectedKind === "video" && !parsedMoment.ok;

  useEffect(() => {
    setMoment("");
    setFailure(null);
  }, [selectedVersion?.id]);

  const addComment = useMutation({
    mutationFn: () =>
      creativeApi.addComment(item.id, {
        body: body.trim(),
        versionId: selectedVersion?.id ?? null,
        // Fork (creative sets): only a comment on one picture of a set names its picture.
        ...(selectedMedia ? { mediaId: selectedMedia.id } : {}),
        mediaTimeSec: selectedKind === "video" && parsedMoment.ok ? parsedMoment.value : null,
        pinX: selectedKind === "image" && draftPin ? draftPin.x : null,
        pinY: selectedKind === "image" && draftPin ? draftPin.y : null,
      }),
    onSuccess: async () => {
      setBody("");
      setMoment("");
      setSent(true);
      onClearPin();
      await queryClient.invalidateQueries({ queryKey: creativeKeys.all });
    },
    onError: (error) => setFailure(t("creative.item.comments.error", { message: errorMessage(error) })),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (body.trim().length === 0 || momentInvalid) return;
    setFailure(null);
    setSent(false);
    addComment.mutate();
  };

  const takeCurrentTime = () => {
    const video = videoRef.current;
    if (video) setMoment(formatMediaTime(video.currentTime));
  };

  const pinLabel = (comment: CreativeComment) => {
    const parts: string[] = [];
    const versionNumber = comment.versionId ? versionNumbers.get(comment.versionId) : undefined;
    if (versionNumber !== undefined) parts.push(`v${versionNumber}`);
    const media = comment.mediaId ? mediaById.get(comment.mediaId) : undefined;
    if (media) parts.push(t("creative.item.set.picture", { name: mediaName(media) }));
    if (comment.mediaTimeSec !== null) parts.push(formatMediaTime(comment.mediaTimeSec));
    const pinNumber = pinNumbers.get(comment.id);
    if (pinNumber !== undefined) parts.push(t("creative.item.comments.pinNumber", { number: pinNumber }));
    return parts.join(" · ");
  };

  const targetLabel = selectedVersion
    ? [
        `v${selectedVersion.versionNumber}`,
        selectedMedia ? t("creative.item.set.picture", { name: mediaName(selectedMedia) }) : null,
        selectedKind === "video" && parsedMoment.ok && parsedMoment.value !== null
          ? formatMediaTime(parsedMoment.value)
          : null,
      ]
        .filter(Boolean)
        .join(" · ")
    : null;

  return (
    <section
      className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 md:p-5"
      aria-labelledby="creative-comments-title"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="creative-comments-title" className="text-base font-semibold text-foreground">
          {t("creative.item.comments.title")}{" "}
          <span className="text-sm font-medium text-muted-foreground">{item.comments.length}</span>
        </h2>
        <span className="text-xs text-muted-foreground">{t("creative.rules.everyone")}</span>
      </div>

      {item.comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("creative.item.comments.empty")}</p>
      ) : (
        <ul className="flex flex-col">
          {item.comments.map((comment) => {
            const label = pinLabel(comment);
            const seekable =
              comment.mediaTimeSec !== null &&
              comment.versionId !== null &&
              mediaKindOf(item.versions.find((version) => version.id === comment.versionId)?.attachment?.contentType) ===
                "video";
            return (
              <li key={comment.id} className="flex gap-3 border-t border-border py-3 first:border-t-0">
                <Avatar name={comment.author.name} kind={comment.author.kind} />
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-foreground">
                      {comment.author.name ?? t("creative.item.comments.unknownAuthor")}
                    </span>
                    <span className="text-muted-foreground">{formatDateTime(comment.createdAt, i18n.language)}</span>
                    {label ? (
                      comment.mediaId && comment.versionId && onSelectMedia && mediaById.has(comment.mediaId) ? (
                        <button
                          type="button"
                          onClick={() => onSelectMedia(comment.versionId!, comment.mediaId!)}
                          aria-label={t("creative.item.set.thumb", {
                            name: mediaName(mediaById.get(comment.mediaId)!),
                            state: label,
                          })}
                          className="inline-flex min-h-6 items-center rounded-full bg-muted px-2 font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          {label}
                        </button>
                      ) : seekable ? (
                        <button
                          type="button"
                          onClick={() => onSeek(comment.versionId!, comment.mediaTimeSec!)}
                          aria-label={t("creative.item.media.jumpTo", { time: label })}
                          className="inline-flex min-h-6 items-center rounded-full bg-muted px-2 font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          {label}
                        </button>
                      ) : (
                        <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">{label}</span>
                      )
                    ) : null}
                  </div>
                  <p className="whitespace-pre-line text-sm leading-relaxed text-foreground">{comment.body}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <form className="flex flex-col gap-2 border-t border-border pt-3" onSubmit={submit}>
        <Label htmlFor="creative-comment-body">{t("creative.item.comments.label")}</Label>
        <Textarea
          id="creative-comment-body"
          rows={3}
          value={body}
          maxLength={4000}
          placeholder={t("creative.item.comments.placeholder")}
          aria-describedby="creative-comment-help"
          onChange={(event) => {
            setBody(event.target.value);
            setSent(false);
          }}
        />
        <p id="creative-comment-help" className="text-xs text-muted-foreground">
          {t("creative.item.comments.helper")}
        </p>
        {item.issue.assigneeAgentName && item.issue.status !== "done" && item.issue.status !== "cancelled" ? (
          <AgentRunState
            issueId={item.issueId}
            agentName={item.issue.assigneeAgentName}
            // The agent's run ended: read its reply or a new version without a reload.
            onWorkEnded={() => void queryClient.invalidateQueries({ queryKey: creativeKeys.all })}
          />
        ) : null}

        {selectedKind === "video" ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="creative-comment-moment">{t("creative.item.comments.momentLabel")}</Label>
              <Input
                id="creative-comment-moment"
                value={moment}
                inputMode="numeric"
                className="w-32"
                placeholder="0:13"
                aria-invalid={momentInvalid || undefined}
                aria-describedby="creative-comment-moment-hint"
                onChange={(event) => setMoment(event.target.value)}
              />
            </div>
            <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={takeCurrentTime}>
              {t("creative.item.comments.useCurrentTime")}
            </Button>
            <p
              id="creative-comment-moment-hint"
              className={momentInvalid ? "w-full text-xs text-destructive" : "w-full text-xs text-muted-foreground"}
            >
              {momentInvalid ? t("creative.item.comments.momentInvalid") : t("creative.item.comments.momentHint")}
            </p>
          </div>
        ) : null}

        {selectedKind === "image" && draftPin ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span aria-live="polite">
              {t("creative.item.comments.point", { x: pinPercent(draftPin.x), y: pinPercent(draftPin.y) })}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("creative.item.comments.removePin")}
              onClick={onClearPin}
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {sent
              ? t("creative.item.comments.added")
              : targetLabel
                ? t("creative.item.comments.target", { target: targetLabel })
                : ""}
          </span>
          <Button
            type="submit"
            className="min-h-11"
            disabled={addComment.isPending || body.trim().length === 0 || momentInvalid}
          >
            {t("creative.item.comments.add")}
          </Button>
        </div>
        {failure ? (
          <p role="alert" className="text-sm text-destructive">
            {failure}
          </p>
        ) : null}
      </form>

      <CreativeAgentMessages
        companyId={item.companyId}
        issueId={item.issueId}
        total={item.agentMessageCount}
        issueHref={issueHref}
      />
    </section>
  );
}
