/**
 * Fork (design fix, owner decision 1, 2026-12-03): pure helpers of the
 * product designs page's screen list. A product can have close to a hundred
 * screens, so from a few dozen the list gets a search
 * box, starts as compact rows and scrolls inside its own panel instead of
 * stretching the page.
 */
import type { DesignScreen } from "@paperclipai/shared";

/** From this many screens the list has a search box and a view switch (rows or pictures). */
export const SCREEN_SEARCH_FROM = 12;
/** From this many screens the list starts as compact rows instead of picture cards. */
export const SCREEN_COMPACT_FROM = 24;
/** Up to this many areas show as chips; more areas use one select, so the panel's header stays short. */
export const SCREEN_AREA_CHIPS_MAX = 6;

export type ScreenListView = "grid" | "compact";

/** The view a list starts in: picture cards for a short list, compact rows for a long one. */
export function defaultScreenListView(count: number): ScreenListView {
  return count >= SCREEN_COMPACT_FROM ? "compact" : "grid";
}

/** Whether a list is long enough for the search box and the view switch. */
export function screenListSearchable(count: number): boolean {
  return count >= SCREEN_SEARCH_FROM;
}

/** How the areas are picked: chips for a few, one select for many. */
export function screenAreaControl(areaCount: number): "chips" | "select" {
  return areaCount > SCREEN_AREA_CHIPS_MAX ? "select" : "chips";
}

/**
 * Text as the search compares it: lower case by Turkish rules, without accents
 * (ö → o, ş → s), and the dotless ı read as i, so "odeme", "ÖDEME" and
 * "Ödeme" find the same screen and "INFO" finds "Info".
 */
export function searchFold(value: string): string {
  return value
    .toLocaleLowerCase("tr")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i");
}

/** A screen's name as the list and the page title show it: "Paywall · WATCH_ADS", or the name alone. */
export function screenTitle(screen: Pick<DesignScreen, "area" | "name">): string {
  return screen.area && screen.area !== screen.name ? `${screen.area} · ${screen.name}` : screen.name;
}

/**
 * The screens of an area (null: every area) that match the search: every
 * word of the search must appear in the screen's area, name or platform.
 * The list's order is kept.
 */
export function filterScreens<T extends Pick<DesignScreen, "area" | "name" | "platform">>(
  screens: readonly T[],
  filter: { area: string | null; query: string },
): T[] {
  const words = searchFold(filter.query).split(/\s+/).filter(Boolean);
  return screens.filter((screen) => {
    if (filter.area !== null && screen.area !== filter.area) return false;
    if (words.length === 0) return true;
    const haystack = searchFold([screen.area, screen.name, screen.platform ?? ""].join(" "));
    return words.every((word) => haystack.includes(word));
  });
}

/**
 * Where a list's scroll box has to move so a row shows in it: null when the
 * row is already in view. Positions are in pixels from the box's top; the row
 * lands a little below the top, so the rows above it stay in sight.
 */
export function scrollTopToReveal(input: {
  rowTop: number;
  rowHeight: number;
  scrollTop: number;
  viewHeight: number;
}): number | null {
  const { rowTop, rowHeight, scrollTop, viewHeight } = input;
  if (viewHeight <= 0) return null;
  if (rowTop >= scrollTop && rowTop + rowHeight <= scrollTop + viewHeight) return null;
  return Math.max(0, Math.round(rowTop - viewHeight / 3));
}
