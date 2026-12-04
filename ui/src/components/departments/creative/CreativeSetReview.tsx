import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, MessageSquare, Wrench, X } from "lucide-react";
import type { CreativeComment, CreativeVersion, CreativeVersionMedia } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { creativeApi, creativeKeys } from "../../../api/creative";
import { useForkTranslation } from "../../../i18n";
import { CreativeMediaViewer } from "./CreativeMediaViewer";
import { mediaName, pickMedia, pinPercent, setCounts, setGroups, versionShowingMedia } from "./creative-model";

interface CreativeSetReviewProps {
  version: CreativeVersion;
  comments: CreativeComment[];
  /** The viewer decides this piece and the version is the newest of an open piece: the pictures can be marked. */
  canMark: boolean;
  selectedMediaId: string | null;
  onSelectMedia: (mediaId: string) => void;
  /** The point picked on the shown picture (shared with the comment box on the piece page). */
  draftPin: { x: number; y: number } | null;
  onPickPoint: (pin: { x: number; y: number } | null) => void;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Fork (creative sets, owner 2026-12-04): a version that is a set of pictures
 * (an App Store screenshot set). Its pictures by language in their order, the
 * chosen one large with its pins, and for the deciders "Tamam" or "Düzelt"
 * on each picture, "Düzelt" with a note at a point of it. The marks go to the
 * designer with the decision: only the pictures to fix come back changed.
 */
export function CreativeSetReview({
  version,
  comments,
  canMark,
  selectedMediaId,
  onSelectMedia,
  draftPin,
  onPickPoint,
}: CreativeSetReviewProps) {
  const { t } = useForkTranslation();
  const queryClient = useQueryClient();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [fixOpen, setFixOpen] = useState(false);
  const [note, setNote] = useState("");
  const [failure, setFailure] = useState<string | null>(null);

  const groups = useMemo(() => setGroups(version.media), [version.media]);
  const ordered = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const selected = pickMedia(version.media, selectedMediaId);
  const counts = setCounts(version.media);
  const pictureComments = useMemo(
    () => (selected ? comments.filter((comment) => comment.mediaId === selected.id) : []),
    [comments, selected],
  );

  useEffect(() => {
    setFixOpen(false);
    setNote("");
    setFailure(null);
  }, [selected?.id]);

  const mark = useMutation({
    mutationFn: (input: { media: CreativeVersionMedia; verdict: "ok" | "fix" | null; note?: string }) =>
      creativeApi.setMediaVerdict(input.media.id, {
        verdict: input.verdict,
        ...(input.note ? { note: input.note, pinX: draftPin?.x ?? null, pinY: draftPin?.y ?? null } : {}),
      }),
    onSuccess: async (_result, input) => {
      setFixOpen(false);
      setNote("");
      if (input.note) onPickPoint(null);
      await queryClient.invalidateQueries({ queryKey: creativeKeys.all });
      // The next picture nobody looked at, so a set is gone through in one pass.
      if (input.verdict) {
        const next = ordered.find((entry) => entry.position > input.media.position && entry.verdict === null);
        if (next) onSelectMedia(next.id);
      }
    },
    onError: (error) => setFailure(t("creative.item.set.markError", { message: errorMessage(error) })),
  });

  if (!selected) return null;
  const index = ordered.findIndex((entry) => entry.id === selected.id);
  const previous = index > 0 ? ordered[index - 1] : null;
  const next = index >= 0 && index < ordered.length - 1 ? ordered[index + 1] : null;
  const shownLabel = `v${version.versionNumber} · ${mediaName(selected)}`;

  const submitFix = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFailure(null);
    mark.mutate({ media: selected, verdict: "fix", note: note.trim() || undefined });
  };

  return (
    <div className="flex flex-col gap-4" aria-label={t("creative.item.set.label")} role="group">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-foreground">
          {t("creative.item.set.summary", { count: version.media.length })}
        </span>
        <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">
          {t("creative.item.set.okCount", { count: counts.ok })}
        </span>
        <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-destructive">
          {t("creative.item.set.fixCount", { count: counts.fix })}
        </span>
        <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-muted-foreground">
          {t("creative.item.set.openCount", { count: counts.open })}
        </span>
      </div>

      <div className="flex flex-col gap-3">
        {groups.map((group) => (
          <div key={group.locale ?? "none"} className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              {group.locale ?? t("creative.item.set.noLocale")}
            </span>
            <ul className="flex gap-2 overflow-x-auto pb-1">
              {group.items.map((entry) => {
                const active = entry.id === selected.id;
                return (
                  <li key={entry.id} className="shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectMedia(entry.id)}
                      aria-pressed={active}
                      aria-label={t("creative.item.set.thumb", {
                        name: mediaName(entry),
                        state: t(`creative.item.set.state.${entry.verdict ?? "open"}`),
                      })}
                      className={cn(
                        "relative block overflow-hidden rounded-lg border-2 bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        active ? "border-foreground" : "border-transparent",
                      )}
                    >
                      <img src={entry.attachment.url} alt="" className="block h-40 w-auto" loading="lazy" />
                      <span className="pointer-events-none absolute left-1 top-1 rounded-md bg-background px-1.5 py-0.5 text-xs font-bold text-foreground">
                        {entry.label ?? entry.position + 1}
                      </span>
                      {entry.verdict ? (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "pointer-events-none absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-background",
                            entry.verdict === "fix" ? "text-destructive" : "text-foreground",
                          )}
                        >
                          {entry.verdict === "fix" ? <Wrench className="size-3" /> : <Check className="size-3" />}
                        </span>
                      ) : null}
                      {entry.commentCount > 0 ? (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute bottom-1 right-1 flex items-center gap-0.5 rounded-md bg-background px-1 text-xs text-foreground"
                        >
                          <MessageSquare className="size-3" />
                          {entry.commentCount}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-9"
            disabled={!previous}
            onClick={() => previous && onSelectMedia(previous.id)}
            aria-label={t("creative.item.set.previous")}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <span className="text-sm font-semibold text-foreground">{shownLabel}</span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-9"
            disabled={!next}
            onClick={() => next && onSelectMedia(next.id)}
            aria-label={t("creative.item.set.next")}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
        <CreativeMediaViewer
          version={versionShowingMedia(version, selected)}
          comments={pictureComments}
          videoRef={videoRef}
          draftPin={draftPin}
          onPickPoint={(pin) => onPickPoint(pin)}
          onSeek={() => undefined}
          label={shownLabel}
        />
        {selected.caption ? <p className="text-xs text-muted-foreground">{selected.caption}</p> : null}
        {selected.verdict ? (
          <p className="text-xs text-muted-foreground">
            {selected.verdictCarried
              ? t("creative.item.set.carried")
              : t(`creative.item.set.markedBy.${selected.verdict}`, { name: selected.verdictByName ?? "—" })}
          </p>
        ) : null}
      </div>

      {canMark ? (
        <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={selected.verdict === "ok" ? "default" : "outline"}
              className="min-h-11"
              aria-pressed={selected.verdict === "ok"}
              disabled={mark.isPending}
              onClick={() => {
                setFailure(null);
                mark.mutate({ media: selected, verdict: selected.verdict === "ok" ? null : "ok" });
              }}
            >
              <Check aria-hidden="true" />
              {t("creative.item.set.ok")}
            </Button>
            <Button
              type="button"
              variant={selected.verdict === "fix" ? "destructive" : "outline"}
              className="min-h-11"
              aria-pressed={selected.verdict === "fix"}
              aria-expanded={fixOpen}
              disabled={mark.isPending}
              onClick={() => setFixOpen((value) => !value)}
            >
              <Wrench aria-hidden="true" />
              {t("creative.item.set.fix")}
            </Button>
            {selected.verdict === "fix" ? (
              <Button
                type="button"
                variant="ghost"
                className="min-h-11"
                disabled={mark.isPending}
                onClick={() => mark.mutate({ media: selected, verdict: null })}
              >
                {t("creative.item.set.clear")}
              </Button>
            ) : null}
          </div>
          {fixOpen ? (
            <form className="flex flex-col gap-2" onSubmit={submitFix}>
              <Label htmlFor="creative-set-fix-note">{t("creative.item.set.fixNoteLabel")}</Label>
              <Textarea
                id="creative-set-fix-note"
                rows={2}
                value={note}
                maxLength={4000}
                placeholder={t("creative.item.set.fixNotePlaceholder")}
                onChange={(event) => setNote(event.target.value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span aria-live="polite" className="flex items-center gap-1">
                  {draftPin
                    ? t("creative.item.comments.point", { x: pinPercent(draftPin.x), y: pinPercent(draftPin.y) })
                    : t("creative.item.set.fixPinHint")}
                  {draftPin ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t("creative.item.comments.removePin")}
                      onClick={() => onPickPoint(null)}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  ) : null}
                </span>
                <Button type="submit" className="min-h-11" disabled={mark.isPending}>
                  {t("creative.item.set.fixSave")}
                </Button>
              </div>
            </form>
          ) : null}
          <p className="text-xs text-muted-foreground">{t("creative.item.set.markHint")}</p>
          {failure ? (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
