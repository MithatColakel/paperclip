import { ImageIcon } from "lucide-react";
import type { DesignScreen } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { ToneChip } from "../creative/CreativeChips";
import { SCREEN_STATUS_TONE, screenStatusKey, screenThumbnail } from "./design-model";
import { screenTitle, type ScreenListView } from "./screen-list-model";

interface ScreenGridProps {
  screens: DesignScreen[];
  selectedId: string | null;
  onSelect: (screenId: string) => void;
  /**
   * Fork (design fix, decision 1): `grid` shows picture cards; `compact` shows
   * one short row per screen, for products with many screens.
   */
  view?: ScreenListView;
}

/** The product's screens: each shows its newest revision (else the picture in the app) and its status. */
export function ScreenGrid({ screens, selectedId, onSelect, view = "grid" }: ScreenGridProps) {
  const { t } = useForkTranslation();
  if (view === "compact") {
    return (
      <ul className="flex flex-col gap-1" aria-label={t("designs.grid.label")}>
        {screens.map((screen) => {
          const selected = screen.id === selectedId;
          const thumbnail = screenThumbnail(screen);
          const status = t(screenStatusKey(screen.status));
          return (
            <li key={screen.id} className="min-w-0">
              {/* The button's text (the screen's name and its status) is its accessible name. */}
              <button
                type="button"
                aria-pressed={selected}
                data-screen-id={screen.id}
                onClick={() => onSelect(screen.id)}
                className={cn(
                  "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg border px-2 py-1 text-left transition-colors md:min-h-10",
                  selected ? "border-foreground bg-accent" : "border-transparent hover:bg-accent",
                )}
              >
                <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
                  {thumbnail ? (
                    <img src={thumbnail.url} alt="" className="block size-full object-contain" loading="lazy" />
                  ) : (
                    <ImageIcon aria-hidden="true" className="size-4 text-muted-foreground" />
                  )}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{screenTitle(screen)}</span>
                {/* A long list marks only the screens that are not as in the app; the rest say it to screen readers. */}
                {screen.status === "live" ? (
                  <span className="sr-only">{status}</span>
                ) : (
                  <ToneChip tone={SCREEN_STATUS_TONE[screen.status]} className="shrink-0">
                    {status}
                  </ToneChip>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    );
  }
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-2" aria-label={t("designs.grid.label")}>
      {screens.map((screen) => {
        const selected = screen.id === selectedId;
        const thumbnail = screenThumbnail(screen);
        return (
          <li key={screen.id} className="min-w-0">
            {/* The button's text (the screen's name and its status pill) is its accessible name. */}
            <button
              type="button"
              aria-pressed={selected}
              data-screen-id={screen.id}
              onClick={() => onSelect(screen.id)}
              className={cn(
                "flex w-full min-w-0 flex-col gap-2 rounded-xl border bg-card p-2 text-left transition-colors",
                selected ? "border-foreground" : "border-border hover:bg-accent",
              )}
            >
              <span className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-muted">
                {thumbnail ? (
                  <img src={thumbnail.url} alt="" className="block size-full object-contain" loading="lazy" />
                ) : (
                  <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground">
                    <ImageIcon aria-hidden="true" className="size-5" />
                    {t("designs.grid.noPicture")}
                  </span>
                )}
              </span>
              <span className="truncate text-sm font-medium text-foreground">{screenTitle(screen)}</span>
              <ToneChip tone={SCREEN_STATUS_TONE[screen.status]} className="self-start">
                {t(screenStatusKey(screen.status))}
              </ToneChip>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
