/**
 * Display helpers of the roadmap screens (fork): status surfaces, names and
 * dates in the viewer's language. Kept out of the component files so they
 * export components only (fast refresh).
 */
import { useCallback, useMemo, type CSSProperties } from "react";
import {
  ROADMAP_PACE_WINDOW_DAYS,
  ROADMAP_TERMINAL_STATUSES,
  type RoadmapItemSummary,
  type RoadmapSchedule,
} from "@paperclipai/shared";
import { useForkTranslation } from "../../../i18n";
import { DAY_MS, dayNumber, type DaySpan, type PlanDates, type RoadmapLane } from "./roadmap-model";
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

// ---------------------------------------------------------------------------
// Fork (roadmap B3): dates with their estimates marked, and how they were found
// ---------------------------------------------------------------------------

/** "12 Kas – 28 Kas (tahmini)": a plan's drawn dates, each estimated one marked; "Tarih yok" without any. */
export function usePlanDatesText() {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  return useCallback(
    (planDates: PlanDates) => {
      const start = dayNumber(planDates.startDate);
      const target = dayNumber(planDates.targetDate);
      if (start === null && target === null) return t("roadmap.noDates");
      const text = (day: number, estimated: boolean) =>
        estimated ? t("roadmap.estimate.dated", { date: dates.day(day) }) : dates.day(day);
      if (start === null || target === null || start === target) {
        const day = (start ?? target)!;
        const estimated = start === null ? planDates.targetEstimated : target === null ? planDates.startEstimated
          : planDates.startEstimated && planDates.targetEstimated;
        return text(day, estimated);
      }
      const [from, to] =
        start <= target
          ? [text(start, planDates.startEstimated), text(target, planDates.targetEstimated)]
          : [text(target, planDates.targetEstimated), text(start, planDates.startEstimated)];
      return t("roadmap.dateRange", { from, to });
    },
    [t, dates],
  );
}

/** Tasks a day with one decimal ("1,5"); two for a slow pace that one decimal would show as 0 ("0,04"). */
export function formatPace(tasksPerDay: number, locale: string): string {
  const digits = tasksPerDay > 0 && tasksPerDay < 0.05 ? 2 : 1;
  return new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(tasksPerDay);
}

/** "başlangıç tahmini", "bitiş tahmini" or "tarihler tahmini"; null when no date is estimated. */
export function estimateNoteKey(planDates: PlanDates): string | null {
  if (planDates.startEstimated && planDates.targetEstimated) return "roadmap.estimate.bothNote";
  if (planDates.startEstimated) return "roadmap.estimate.startNote";
  if (planDates.targetEstimated) return "roadmap.estimate.targetNote";
  return null;
}

/**
 * How a release's dates were found when they are not its own, one plain
 * sentence each (start, then end); empty for a plan that has its own dates.
 */
export function useScheduleExplanation() {
  const { t, i18n } = useForkTranslation();
  const locale = roadmapLocale(i18n.language);
  const dates = useRoadmapDates();
  return useCallback(
    (item: Pick<RoadmapItemSummary, "kind" | "status"> & { schedule?: RoadmapSchedule }): string[] => {
      const schedule = item.schedule;
      if (item.kind !== "release" || !schedule) return [];
      const lines: string[] = [];
      if (schedule.startDate && (schedule.startBasis === "first_task_started" || schedule.startBasis === "first_task_linked")) {
        lines.push(t(`roadmap.estimate.how.${schedule.startBasis}`));
      }
      const basis = schedule.targetDate ? schedule.targetBasis : null;
      const pace = schedule.pace;
      // The pace sentence: this release's own, or its product's (also behind a dated wait).
      const paceSource = pace ? pace.source ?? (basis === "pace_product" ? "product" : "release") : null;
      if (pace && (basis === "pace_release" || basis === "pace_product" || basis === "wait_until")) {
        lines.push(
          t(`roadmap.estimate.how.${paceSource === "product" ? "pace_product" : "pace_release"}`, {
            days: pace.windowDays,
            pace: formatPace(pace.tasksPerDay, locale),
            count: pace.openTasks,
          }),
        );
        if (paceSource === "product" && (pace.queuedOpenTasks ?? 0) > 0) {
          lines.push(t("roadmap.estimate.how.queued", { count: pace.queuedOpenTasks }));
        }
      }
      const targetDay = dayNumber(schedule.targetDate);
      if (basis === "released" || basis === "no_open_tasks") {
        lines.push(t(`roadmap.estimate.how.${basis}`));
      } else if (basis === "wait_until" && targetDay !== null) {
        lines.push(t("roadmap.estimate.how.wait_until", { date: dates.day(targetDay) }));
      } else if (
        !schedule.targetDate &&
        schedule.startDate &&
        schedule.startBasis !== "stored" &&
        !ROADMAP_TERMINAL_STATUSES.includes(item.status)
      ) {
        // It has tasks (its start came from them) but no product task was finished lately: no end is made up.
        lines.push(t("roadmap.estimate.how.noEnd", { days: ROADMAP_PACE_WINDOW_DAYS }));
      }
      return lines;
    },
    [t, locale, dates],
  );
}

/**
 * B5: a release a task can go into, as its option reads: "Securefield iOS
 * 7.6 · Yayına hazır · bitiş 3 Ara (tahmini)" (the end left out when it has none).
 */
export function useLinkTargetLabel() {
  const { t } = useForkTranslation();
  const dates = useRoadmapDates();
  return useCallback(
    (item: Pick<RoadmapItemSummary, "displayLabel" | "title" | "status" | "startDate" | "targetDate" | "schedule">) => {
      const name = item.displayLabel?.trim() ? item.displayLabel : item.title;
      const parts = [name, t(`roadmap.status.${item.status}`)];
      const schedule = item.schedule;
      const end = dayNumber(schedule ? schedule.targetDate : item.targetDate);
      if (end !== null) {
        const day = dates.day(end);
        const estimated = Boolean(schedule?.targetEstimated);
        parts.push(t("roadmap.unassigned.targetEnd", { date: estimated ? t("roadmap.estimate.dated", { date: day }) : day }));
      }
      return parts.join(" · ");
    },
    [t, dates],
  );
}
