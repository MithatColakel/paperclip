/**
 * Pure helpers of the version history page (fork): which store language a
 * released version opens with, and how its dates read.
 */
import type { ReleasePlatform, VersionHistoryRelease } from "@paperclipai/shared";

export { defaultStoreLocale } from "../../../components/departments/roadmap/release-notes-model";

/**
 * The day a version went out, as a calendar date ("2026-11-20") in the
 * viewer's time zone (or `timeZone`), or null when unknown. A release at
 * 22:30 UTC is the next day for a viewer in Türkiye.
 */
export function releaseDay(release: Pick<VersionHistoryRelease, "releasedAt">, timeZone?: string): string | null {
  if (!release.releasedAt) return null;
  const time = Date.parse(release.releasedAt);
  if (Number.isNaN(time)) return null;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(
    new Date(time),
  );
  const part = (type: "year" | "month" | "day") => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

const STORE_PLATFORMS: readonly string[] = ["ios", "macos", "android"] satisfies readonly ReleasePlatform[];

/** Store apps are "in the store" (Mağazada); servers, panels, the web and other products are "live" (Yayında). */
export function isStorePlatform(platform: string | null | undefined): boolean {
  return Boolean(platform && STORE_PLATFORMS.includes(platform));
}

/** How many more open releases exist than the short list shows. */
export function moreUpcoming(total: number, shown: number): number {
  return Math.max(0, total - shown);
}

const PROJECT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Product ids are UUIDs; any other text in the address cannot be a product. */
export function isProjectId(value: string | null | undefined): boolean {
  return Boolean(value && PROJECT_ID_RE.test(value));
}
