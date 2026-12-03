import { useEffect, useId, useMemo, useRef, useState } from "react";
import { LayoutGrid, List, Search } from "lucide-react";
import type { DesignScreen } from "@paperclipai/shared";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/select";
import { useForkTranslation } from "../../../i18n";
import { ScreenGrid } from "./ScreenGrid";
import { screenAreas } from "./design-model";
import {
  defaultScreenListView,
  filterScreens,
  screenAreaControl,
  screenListSearchable,
  screenTitle,
  scrollTopToReveal,
  type ScreenListView,
} from "./screen-list-model";

interface ScreenListPanelProps {
  screens: DesignScreen[];
  selectedId: string | null;
  onSelect: (screenId: string) => void;
}

const VIEW_ICONS = { compact: List, grid: LayoutGrid } as const;

/**
 * Fork (design fix, owner decision 1): the product's screens in a panel of
 * their own. On wide screens the panel stays in place (sticky) at about the
 * window's height and its list scrolls inside it, so a product with many
 * screens never stretches the page next to the one screen on show; on
 * tablets and phones it sits above the screen with a capped, scrolling list.
 * A long list gets a search box and starts as compact rows; areas are chips,
 * or one select when there are many.
 */
export function ScreenListPanel({ screens, selectedId, onSelect }: ScreenListPanelProps) {
  const { t } = useForkTranslation();
  const ids = useId();
  const [area, setArea] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ScreenListView>(() => defaultScreenListView(screens.length));
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const areas = useMemo(() => screenAreas(screens), [screens]);
  const searchable = screenListSearchable(screens.length);
  // A short list has no search box, so no search can hide a screen there.
  const activeQuery = searchable ? query : "";
  const shown = useMemo(() => filterScreens(screens, { area, query: activeQuery }), [screens, area, activeQuery]);
  const filtered = area !== null || activeQuery.trim().length > 0;
  const selected = selectedId ? screens.find((screen) => screen.id === selectedId) ?? null : null;
  const selectedHidden = Boolean(selected) && !shown.some((screen) => screen.id === selectedId);
  const areaCount = (entry: string | null) => filterScreens(screens, { area: entry, query: activeQuery }).length;

  const clearFilter = () => {
    setArea(null);
    setQuery("");
  };

  // The selected screen (a link's ?screen=, or a pick) stays in sight inside the list's own scroll box.
  // The box's scrollTop moves, never the page: scrollIntoView would scroll every container around it.
  useEffect(() => {
    const box = scrollRef.current;
    if (!box || !selectedId) return;
    const row = [...box.querySelectorAll<HTMLElement>("[data-screen-id]")].find((node) => node.dataset.screenId === selectedId);
    if (!row) return;
    const boxRect = box.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const next = scrollTopToReveal({
      rowTop: rowRect.top - boxRect.top + box.scrollTop,
      rowHeight: rowRect.height,
      scrollTop: box.scrollTop,
      viewHeight: box.clientHeight,
    });
    if (next !== null) box.scrollTop = next;
  }, [selectedId, view]);

  return (
    <section
      aria-labelledby={`${ids}-title`}
      className={cn(
        "flex w-full min-w-0 flex-col gap-3",
        // Wide screens: the panel stays in place at about the window's height; its list scrolls inside it.
        "lg:sticky lg:top-4 lg:max-h-(--sz-calc-33) lg:w-64 lg:shrink-0 lg:rounded-xl lg:border lg:border-border lg:bg-card lg:p-3 xl:w-72 2xl:w-80",
      )}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 id={`${ids}-title`} className="text-sm font-semibold text-foreground">
            {t("designs.list.title")}{" "}
            <span className="text-xs font-medium text-muted-foreground">{screens.length}</span>
          </h2>
          {searchable ? (
            <div className="flex items-center gap-1" role="group" aria-label={t("designs.list.view.label")}>
              {(["compact", "grid"] as const).map((entry) => {
                const Icon = VIEW_ICONS[entry];
                return (
                  <Button
                    key={entry}
                    type="button"
                    variant={view === entry ? "secondary" : "ghost"}
                    size="icon-sm"
                    className="size-11 md:size-8"
                    aria-pressed={view === entry}
                    aria-label={t(`designs.list.view.${entry}`)}
                    title={t(`designs.list.view.${entry}`)}
                    onClick={() => setView(entry)}
                  >
                    <Icon aria-hidden="true" />
                  </Button>
                );
              })}
            </div>
          ) : null}
        </div>

        {searchable ? (
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="search"
              value={query}
              autoComplete="off"
              aria-label={t("designs.list.search")}
              placeholder={t("designs.list.searchPlaceholder")}
              className="min-h-11 pl-8 md:min-h-9"
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        ) : null}

        {areas.length > 1 && screenAreaControl(areas.length) === "select" ? (
          <div className="flex flex-col gap-1">
            <label htmlFor={`${ids}-area`} className="text-xs font-medium text-muted-foreground">
              {t("designs.areas.label")}
            </label>
            <NativeSelect
              id={`${ids}-area`}
              value={area ?? ""}
              className="min-h-11 w-full text-base md:min-h-9 md:text-sm"
              onChange={(event) => setArea(event.target.value === "" ? null : event.target.value)}
            >
              <option value="">{t("designs.list.areaOption", { area: t("designs.areas.all"), count: areaCount(null) })}</option>
              {areas.map((entry) => (
                <option key={entry} value={entry}>
                  {t("designs.list.areaOption", { area: entry, count: areaCount(entry) })}
                </option>
              ))}
            </NativeSelect>
          </div>
        ) : areas.length > 0 ? (
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("designs.areas.label")}>
            {[null, ...areas].map((entry) => {
              const pressed = area === entry;
              return (
                <button
                  key={entry ?? "all"}
                  type="button"
                  aria-pressed={pressed}
                  onClick={() => setArea(entry)}
                  className={cn(
                    "inline-flex min-h-11 items-center gap-2 rounded-full border px-3 text-sm font-medium transition-colors md:min-h-9",
                    pressed ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-accent",
                  )}
                >
                  {entry ?? t("designs.areas.all")}
                  <span className={pressed ? "text-background" : "text-muted-foreground"}>{areaCount(entry)}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {filtered && searchable ? (
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {t("designs.list.results", { shown: shown.length, total: screens.length })}
          </p>
        ) : null}
      </div>

      {selected && selectedHidden ? (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted px-3 py-2 text-xs text-foreground">
          {t("designs.list.selectedHidden", { name: screenTitle(selected) })}
          <Button type="button" variant="link" className="h-auto min-h-11 p-0 text-xs md:min-h-0" onClick={clearFilter}>
            {t("designs.list.clear")}
          </Button>
        </p>
      ) : null}

      {/* Phones and tablets: a capped list above the screen. Wide screens: the panel's own scroll box. */}
      <div
        ref={scrollRef}
        className="max-h-(--sz-50vh) min-h-0 overflow-y-auto p-1 lg:max-h-none lg:flex-1 lg:overscroll-contain"
      >
        {shown.length === 0 ? (
          <div className="flex flex-col items-start gap-2 px-1 py-2 text-sm text-muted-foreground">
            <p>{t("designs.list.noMatch")}</p>
            <Button type="button" variant="outline" className="min-h-11 md:min-h-9" onClick={clearFilter}>
              {t("designs.list.clear")}
            </Button>
          </div>
        ) : (
          <ScreenGrid screens={shown} selectedId={selectedId} onSelect={onSelect} view={view} />
        )}
      </div>
    </section>
  );
}
