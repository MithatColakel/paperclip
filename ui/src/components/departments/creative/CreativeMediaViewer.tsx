import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode, RefObject } from "react";
import { FileText, ImageIcon, type LucideIcon } from "lucide-react";
import type { CreativeComment, CreativeVersion } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import {
  KEYBOARD_PIN_START,
  commentMoments,
  formatMediaTime,
  mediaKindOf,
  movePin,
  numberedImagePins,
  pinFromClick,
  pinPercent,
} from "./creative-model";

interface CreativeMediaViewerProps {
  version: CreativeVersion | null;
  comments: CreativeComment[];
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Point picked for the comment being written (images only). */
  draftPin: { x: number; y: number } | null;
  /** Fork (design revisions): left out where no point can be marked (a screen's baseline); the image is then still. */
  onPickPoint?: (pin: { x: number; y: number }) => void;
  onSeek: (seconds: number) => void;
  /** Fork (design revisions): the badge text when "vN" does not name the picture (a screen's revision). */
  label?: string;
}

function pinStyle(x: number, y: number): CSSProperties {
  return { left: `${pinPercent(x)}%`, top: `${pinPercent(y)}%` };
}

function Placeholder({ icon: Icon, text, children }: { icon: LucideIcon; text: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-64 flex-col items-center justify-center gap-2 rounded-xl bg-muted p-6 text-center text-sm text-muted-foreground">
      <Icon className="size-6" aria-hidden="true" />
      <p>{text}</p>
      {children}
    </div>
  );
}

/** The selected version's file: an image (with comment pins), a video (with comment moments) or a placeholder. */
export function CreativeMediaViewer({
  version,
  comments,
  videoRef,
  draftPin,
  onPickPoint,
  onSeek,
  label,
}: CreativeMediaViewerProps) {
  const { t } = useForkTranslation();

  if (!version) return <Placeholder icon={ImageIcon} text={t("creative.item.media.noVersions")} />;
  const attachment = version.attachment;
  if (!attachment) return <Placeholder icon={ImageIcon} text={t("creative.item.media.noFile")} />;

  const versionLabel = label ?? `v${version.versionNumber}`;
  const kind = mediaKindOf(attachment.contentType);

  if (kind === "image" && !onPickPoint) {
    // Fork (design revisions): a picture no point can be marked on.
    return (
      <figure className="flex flex-col items-center gap-2">
        <div className="relative inline-block max-w-full overflow-hidden rounded-xl bg-muted">
          <img
            src={attachment.url}
            alt={t("creative.item.media.imageAlt", { version: versionLabel })}
            className="block max-h-(--sz-70vh) max-w-full"
          />
          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-background px-2 py-0.5 text-xs font-bold text-foreground">
            {versionLabel}
          </span>
        </div>
      </figure>
    );
  }

  if (kind === "image" && onPickPoint) {
    const pickPoint = onPickPoint;
    const pins = numberedImagePins(comments, version.id);
    const pick = (event: MouseEvent<HTMLButtonElement>) => {
      // Enter or Space on the button: there is no pointer position, so the pin starts in the middle.
      if (event.detail === 0) {
        if (!draftPin) pickPoint({ ...KEYBOARD_PIN_START });
        return;
      }
      const pin = pinFromClick(event, event.currentTarget.getBoundingClientRect());
      if (pin) pickPoint(pin);
    };
    const nudge = (event: KeyboardEvent<HTMLButtonElement>) => {
      if (!draftPin) return;
      const moved = movePin(draftPin, event.key, event.shiftKey);
      if (!moved) return;
      event.preventDefault();
      pickPoint(moved);
    };
    return (
      <figure className="flex flex-col items-center gap-2">
        <button
          type="button"
          onClick={pick}
          onKeyDown={nudge}
          aria-label={t("creative.item.media.pinImage", { version: versionLabel })}
          aria-describedby="creative-pin-hint"
          className="relative inline-block max-w-full cursor-crosshair overflow-hidden rounded-xl bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <img
            src={attachment.url}
            alt={t("creative.item.media.imageAlt", { version: versionLabel })}
            className="block max-h-(--sz-70vh) max-w-full"
          />
          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-background px-2 py-0.5 text-xs font-bold text-foreground">
            {versionLabel}
          </span>
          {pins.map((pin) => (
            <span
              key={pin.comment.id}
              aria-hidden="true"
              title={pin.comment.body}
              className="pointer-events-none absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-background bg-foreground text-xs font-semibold text-background"
              style={pinStyle(pin.x, pin.y)}
            >
              {pin.number}
            </span>
          ))}
          {draftPin ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-foreground bg-background"
              style={pinStyle(draftPin.x, draftPin.y)}
            />
          ) : null}
        </button>
        <figcaption id="creative-pin-hint" className="text-xs text-muted-foreground">
          {t("creative.item.media.pinHint")}
        </figcaption>
      </figure>
    );
  }

  if (kind === "video") {
    const moments = commentMoments(comments, version.id);
    return (
      <figure className="flex flex-col gap-2">
        <div className="relative">
          <video
            ref={videoRef}
            key={attachment.id}
            src={attachment.url}
            controls
            preload="metadata"
            className="mx-auto block max-h-(--sz-70vh) w-full rounded-xl bg-muted"
          >
            {t("creative.item.media.videoFallback")}
          </video>
          <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-background px-2 py-0.5 text-xs font-bold text-foreground">
            {versionLabel}
          </span>
        </div>
        {moments.length > 0 ? (
          <figcaption className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            <span>{t("creative.item.media.moments")}</span>
            {moments.map((seconds) => (
              <button
                key={seconds}
                type="button"
                onClick={() => onSeek(seconds)}
                aria-label={t("creative.item.media.jumpTo", { time: formatMediaTime(seconds) })}
                className={cn(
                  "inline-flex min-h-7 items-center rounded-full border border-border px-2 font-mono text-xs text-foreground",
                  "transition-colors hover:bg-accent",
                )}
              >
                {formatMediaTime(seconds)}
              </button>
            ))}
          </figcaption>
        ) : null}
      </figure>
    );
  }

  return (
    <Placeholder icon={FileText} text={t("creative.item.media.otherFile")}>
      <a
        href={attachment.url}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-foreground underline-offset-4 hover:underline"
      >
        {t("creative.item.media.openFile")}
      </a>
    </Placeholder>
  );
}
