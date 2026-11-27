/**
 * Display helpers of the roadmap screens (fork): status surfaces, names and
 * dates in the viewer's language. Kept out of the component files so they
 * export components only (fast refresh).
 */
import { useCallback, useMemo, type CSSProperties } from "react";
import type { RoadmapItemSummary } from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { DAY_MS, type DaySpan, type RoadmapLane } from "./roadmap-model";
import { TONE_SURFACE, checklistStepId, type StatusTone } from "./roadmap-status";

/** Points the shared `.status-chip` / `.status-fill` helpers at a status hue. */
export function hueStyle(cssVar: string): CSSProperties {
  return { "--sc": `var(${cssVar})` } as CSSProperties;
}

/** Classes and hue of a status surface (bar, pill, legend swatch); see `TONE_SURFACE`. */
export function toneSurface(tone: StatusTone): { className: string; style: CSSProperties | undefined } {
  const surface = TONE_SURFACE[tone];
  return { className: surface.className, style: surface.hue ? hueStyle(surface.hue) : undefined };
}

/** A checklist step's text in the viewer's language: template steps are translated, own steps stay as written. */
export function useChecklistStepText() {
  const { t } = useForkTranslation();
  return useCallback(
    (label: string) => {
      const id = checklistStepId(label);
      return id ? t(`roadmap.steps.${id}`) : label;
    },
    [t],
  );
}

export function roadmapLocale(language: string | undefined): string {
  return language === "tr" ? "tr-TR" : "en-US";
}

/** The short name of a plan: its version label, else its title. */
export function planName(item: Pick<RoadmapItemSummary, "label" | "title">): string {
  return item.label?.trim() ? item.label : item.title;
}

/** Date formatting for calendar days (day numbers) in the viewer's language. */
export function useRoadmapDates() {
  const { i18n } = useForkTranslation();
  const locale = roadmapLocale(i18n.language);
  return useMemo(() => {
    const short = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" });
    const shortWithYear = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    const long = new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", timeZone: "UTC" });
    const dateTime = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
    const toDate = (day: number) => new Date(day * DAY_MS);
    const currentYear = new Date().getFullYear();
    return {
      locale,
      short: (day: number) => short.format(toDate(day)),
      shortWithYear: (day: number) => shortWithYear.format(toDate(day)),
      /** Short date that names the year only when it is not the current one. */
      day: (day: number) =>
        (toDate(day).getUTCFullYear() === currentYear ? short : shortWithYear).format(toDate(day)),
      long: (day: number) => long.format(toDate(day)),
      weekday: (day: number) => weekday.format(toDate(day)),
      /** A timestamp in the viewer's own time zone (as written when it is not a valid time). */
      dateTime: (iso: string) => {
        const time = Date.parse(iso);
        return Number.isNaN(time) ? iso : dateTime.format(new Date(time));
      },
    };
  }, [locale]);
}

/** "12 Nov – 28 Nov", one date for a one-day plan, or "no dates". */
export function useSpanText() {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  return (span: DaySpan | null) => {
    if (!span) return t("roadmap.noDates");
    if (span.start === span.end) return dates.day(span.start);
    return t("roadmap.dateRange", { from: dates.day(span.start), to: dates.day(span.end) });
  };
}

/** A lane's product or room name, with a plain name for plans without one. */
export function useLaneName() {
  const { t } = useForkTranslation();
  return (lane: RoadmapLane) => lane.name ?? (lane.kind === "product" ? t("roadmap.noProduct") : t("roadmap.noRoom"));
}
