/** Time helpers for the agent work page (fork). Pure; the page passes the clock in. */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;
/** A run that has been going this long is marked "taking long". */
export const LONG_RUN_MS = 2 * HOUR_MS;

export type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface DurationParts {
  days: number;
  hours: number;
  minutes: number;
}

/** Whole days, hours and minutes of a duration; negative durations count as zero. */
export function durationParts(ms: number): DurationParts {
  const totalMinutes = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / MINUTE_MS));
  return {
    days: Math.floor(totalMinutes / (24 * 60)),
    hours: Math.floor((totalMinutes % (24 * 60)) / 60),
    minutes: totalMinutes % 60,
  };
}

/** "45 dk", "2 sa 10 dk", "3 gün 4 sa" (or the English forms), at most two units. */
export function formatDuration(ms: number, t: Translate): string {
  const { days, hours, minutes } = durationParts(ms);
  if (days > 0) {
    return hours > 0 ? t("agentWork.duration.daysHours", { days, hours }) : t("agentWork.duration.days", { value: days });
  }
  if (hours > 0) {
    return minutes > 0
      ? t("agentWork.duration.hoursMinutes", { hours, minutes })
      : t("agentWork.duration.hours", { value: hours });
  }
  if (minutes > 0) return t("agentWork.duration.minutes", { value: minutes });
  return t("agentWork.duration.underMinute");
}

/** Milliseconds from an ISO time to now; zero when the time is missing or in the future. */
export function elapsedSince(iso: string | null | undefined, now: number): number {
  if (!iso) return 0;
  const time = Date.parse(iso);
  return Number.isFinite(time) ? Math.max(0, now - time) : 0;
}

export function localeOf(language: string): string {
  return language.toLowerCase().startsWith("tr") ? "tr-TR" : "en-US";
}

/** "09:25" in the viewer's language and time zone. */
export function formatClock(value: string | number | Date, language: string): string {
  return new Intl.DateTimeFormat(localeOf(language), { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

/** "26 Kas" / "Nov 26". */
export function formatDay(value: string | number | Date, language: string): string {
  return new Intl.DateTimeFormat(localeOf(language), { day: "numeric", month: "short" }).format(new Date(value));
}

/** The clock time when it is today, else the day and the time ("27 Kas 09:00"). */
export function formatDayTime(value: string | number | Date, language: string, now: number): string {
  const date = new Date(value);
  const clock = formatClock(date, language);
  return date.toDateString() === new Date(now).toDateString() ? clock : `${formatDay(date, language)} ${clock}`;
}

/** The viewer's local midnight of the given moment. */
export function localDayStart(now: number): Date {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  return date;
}

/** "2026-11-26" for the viewer's local day, used to refresh "done today" at midnight. */
export function localDayKey(now: number): string {
  const date = new Date(now);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}
