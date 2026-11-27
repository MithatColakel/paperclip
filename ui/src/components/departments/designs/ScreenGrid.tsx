import { ImageIcon } from "lucide-react";
import type { DesignScreen } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { useForkTranslation } from "../../../i18n";
import { ToneChip } from "../creative/CreativeChips";
import { SCREEN_STATUS_TONE, screenStatusKey, screenThumbnail } from "./design-model";

interface ScreenGridProps {
  screens: DesignScreen[];
  selectedId: string | null;
  onSelect: (screenId: string) => void;
}

/** The product's screens: each shows its newest revision (else the picture in the app) and its status. */
export function ScreenGrid({ screens, selectedId, onSelect }: ScreenGridProps) {
  const { t } = useForkTranslation();
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-2" aria-label={t("designs.grid.label")}>
      {screens.map((screen) => {
        const selected = screen.id === selectedId;
        const thumbnail = screenThumbnail(screen);
        const name = screen.area && screen.area !== screen.name ? `${screen.area} · ${screen.name}` : screen.name;
        return (
          <li key={screen.id} className="min-w-0">
            {/* The button's text (the screen's name and its status pill) is its accessible name. */}
            <button
              type="button"
              aria-pressed={selected}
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
              <span className="truncate text-sm font-medium text-foreground">{name}</span>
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
