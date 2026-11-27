import { localeFor, type PermissionLanguage } from "./integration-status";

/** Date and time text for the permissions tab, in the person's language. */

function validDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** "26 Kas" / "Nov 26", with the year when it is not this year. */
export function formatShortDate(iso: string | null | undefined, language: PermissionLanguage, now: Date = new Date()) {
  const date = validDate(iso);
  if (!date) return "";
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat(localeFor(language), {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

export function formatClock(iso: string | null | undefined, language: PermissionLanguage) {
  const date = validDate(iso);
  if (!date) return "";
  return new Intl.DateTimeFormat(localeFor(language), { hour: "2-digit", minute: "2-digit" }).format(date);
}

/** "bugün 09:41" for today (via `today`), otherwise "26 Kas 09:41". */
export function formatWhen(
  iso: string | null | undefined,
  language: PermissionLanguage,
  today: (time: string) => string,
  now: Date = new Date(),
) {
  const date = validDate(iso);
  if (!date) return "";
  const time = formatClock(iso, language);
  if (date.toDateString() === now.toDateString()) return today(time);
  return `${formatShortDate(iso, language, now)} ${time}`;
}

export function formatCount(value: number, language: PermissionLanguage) {
  return new Intl.NumberFormat(localeFor(language)).format(value);
}
