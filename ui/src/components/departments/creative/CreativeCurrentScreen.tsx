import { useId, useState } from "react";
import { ImageIcon } from "lucide-react";
import type { DesignScreen } from "@paperclipai/shared";
import { NativeSelect } from "@/components/ui/select";
import { useForkTranslation } from "../../../i18n";

/** Only web links open from here (a stored link could name another scheme). */
function webLink(value: string | null): string | null {
  return value && /^https?:\/\//i.test(value) ? value : null;
}

interface CreativeCurrentScreenProps {
  /** The product screens the proposal changes (at least one). */
  screens: DesignScreen[];
}

/**
 * "Karşılaştır": the screen as it is in the app now, shown next to the
 * proposal's selected version. Fork (design revisions): that is the screen's
 * live picture (the approved revision once built), else its baseline.
 */
export function CreativeCurrentScreen({ screens }: CreativeCurrentScreenProps) {
  const { t } = useForkTranslation();
  const selectId = useId();
  const [screenId, setScreenId] = useState<string | null>(null);
  const screen = screens.find((entry) => entry.id === screenId) ?? screens[0];
  if (!screen) return null;
  const name = screen.area && screen.area !== screen.name ? `${screen.area} · ${screen.name}` : screen.name;
  const sourceUrl = webLink(screen.sourceUrl);
  const picture = screen.live ?? screen.current;

  return (
    <figure className="flex min-w-0 flex-col gap-2">
      <figcaption className="flex flex-col gap-1 text-xs text-muted-foreground">
        <span className="text-sm font-semibold text-foreground">{t("creative.item.compare.live", { screen: name })}</span>
        {picture?.versionLabel ? (
          <span>{t("creative.item.compare.liveVersion", { label: picture.versionLabel })}</span>
        ) : null}
      </figcaption>
      {screens.length > 1 ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={selectId} className="text-xs text-muted-foreground">
            {t("creative.item.compare.screen")}
          </label>
          <NativeSelect id={selectId} value={screen.id} onChange={(event) => setScreenId(event.target.value)}>
            {screens.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.area && entry.area !== entry.name ? `${entry.area} · ${entry.name}` : entry.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      ) : null}
      {picture ? (
        <img
          src={picture.url}
          alt={t("creative.item.compare.imageAlt", { screen: name })}
          className="mx-auto block max-h-(--sz-70vh) max-w-full rounded-xl bg-muted"
        />
      ) : (
        <div className="flex min-h-64 flex-col items-center justify-center gap-2 rounded-xl bg-muted p-6 text-center text-sm text-muted-foreground">
          <ImageIcon className="size-6" aria-hidden="true" />
          <p>{t("creative.item.compare.noPicture")}</p>
        </div>
      )}
      {sourceUrl ? (
        <a
          href={sourceUrl}
          target="_blank"
          rel="noreferrer"
          className="self-start text-xs font-medium text-foreground underline-offset-4 hover:underline"
        >
          {t("creative.item.compare.openSource")}
        </a>
      ) : null}
    </figure>
  );
}
