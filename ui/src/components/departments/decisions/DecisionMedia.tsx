import { useState } from "react";
import { FileText, Maximize2 } from "lucide-react";
import type { DecisionCenterMedia } from "@paperclipai/shared";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useForkTranslation } from "../../../i18n";
import { mediaKindOf } from "../creative/creative-model";
import { useDialogReturnFocus } from "./useDialogReturnFocus";

interface DecisionMediaProps {
  media: readonly DecisionCenterMedia[];
  /** The card's question: the enlarged picture is titled with it. */
  question: string;
}

/**
 * A decision card's pictures and videos (fork, UI tour B2): small pictures
 * that open large on click, a player for each video, and each caption under
 * its picture. The files are read with the viewer's own access. Closing the
 * large picture puts the focus back on its small one.
 */
export function DecisionMedia({ media, question }: DecisionMediaProps) {
  const { t } = useForkTranslation();
  const [openId, setOpenId] = useState<string | null>(null);
  const returnFocus = useDialogReturnFocus();
  if (media.length === 0) return null;
  const opened = media.find((entry) => entry.attachmentId === openId) ?? null;
  const openedNumber = opened ? media.indexOf(opened) + 1 : 0;

  return (
    <>
      <ul className="flex flex-wrap gap-3" aria-label={t("decisionCenter.media.label")}>
        {media.map((entry, index) => {
          const kind = mediaKindOf(entry.contentType);
          const number = index + 1;
          const name = entry.caption ?? t("decisionCenter.media.item", { number });
          return (
            <li key={entry.attachmentId} className={kind === "video" ? "w-full sm:w-72" : "w-36 sm:w-44"}>
              <figure className="flex flex-col gap-1.5">
                {kind === "image" ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      returnFocus.remember(event.currentTarget);
                      setOpenId(entry.attachmentId);
                    }}
                    aria-label={t("decisionCenter.media.enlarge", { name })}
                    className="group relative block overflow-hidden rounded-lg border border-border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <img
                      src={entry.url}
                      alt={entry.caption ?? t("decisionCenter.media.item", { number })}
                      loading="lazy"
                      className="block h-40 w-full object-contain"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute right-1.5 top-1.5 rounded-md bg-background p-1 text-foreground opacity-80 transition-opacity group-hover:opacity-100"
                    >
                      <Maximize2 className="size-3.5" />
                    </span>
                  </button>
                ) : kind === "video" ? (
                  <video
                    src={entry.url}
                    controls
                    preload="metadata"
                    aria-label={name}
                    className="block max-h-80 w-full rounded-lg border border-border bg-muted"
                  >
                    {t("decisionCenter.media.videoFallback")}
                  </video>
                ) : (
                  <a
                    href={entry.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex h-40 flex-col items-center justify-center gap-2 rounded-lg border border-border bg-muted p-3 text-center text-sm font-medium text-foreground underline-offset-4 hover:underline"
                  >
                    <FileText className="size-5" aria-hidden="true" />
                    {t("decisionCenter.media.openFile")}
                  </a>
                )}
                {entry.caption ? (
                  <figcaption className="text-xs leading-snug text-muted-foreground">{entry.caption}</figcaption>
                ) : null}
              </figure>
            </li>
          );
        })}
      </ul>

      <Dialog open={opened !== null} onOpenChange={(open) => (open ? undefined : setOpenId(null))}>
        {opened ? (
          <DialogContent className="sm:max-w-4xl" {...returnFocus.contentProps}>
            <DialogTitle className="pr-8 text-base leading-snug">{question}</DialogTitle>
            <DialogDescription>
              {opened.caption ?? t("decisionCenter.media.item", { number: openedNumber })}
            </DialogDescription>
            <img
              src={opened.url}
              alt={opened.caption ?? t("decisionCenter.media.item", { number: openedNumber })}
              className="mx-auto block max-h-(--sz-70vh) max-w-full rounded-lg bg-muted object-contain"
            />
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}
