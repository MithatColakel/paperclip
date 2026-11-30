/**
 * Fork (finance): AppsFlyer as a server-pull source (doc/business-finance.md §8.9): what the screens and the server
 * share. The app id the owner types when adding the source, the day boundary of AppsFlyer's reports, the channels an
 * attribution row is counted in and the read's small limits. The protocol itself (URLs, the CSV header, the media
 * sources behind each channel) stays with the server provider (`server/src/services/business-finance/providers/`).
 * Public through `../business-finance.ts`.
 */
import { BUSINESS_AD_CHANNELS, type BusinessAdChannel, type BusinessSourceService } from "./constants.js";

/** An iOS app id as AppsFlyer names it: `id` and the App Store number ("iOS apps must start with ID", fact D1). */
export const BUSINESS_APPSFLYER_APP_ID_PATTERN = /^id[0-9]+$/;
/** Longer ids are refused before the pattern (App Store numbers have 9 to 10 digits today). */
export const BUSINESS_APPSFLYER_APP_ID_MAX_LENGTH = 32;

/** Whether a typed app id is an AppsFlyer iOS app id (`id` + digits, at most 32 characters). */
export function isAppsflyerAppId(value: unknown): value is string {
  return typeof value === "string"
    && value.length <= BUSINESS_APPSFLYER_APP_ID_MAX_LENGTH
    && BUSINESS_APPSFLYER_APP_ID_PATTERN.test(value);
}

/** Services whose source is one provider app, named by the id the owner types (`provider_app_id`). */
export const BUSINESS_APP_ID_SOURCE_SERVICES = ["appsflyer"] as const satisfies readonly BusinessSourceService[];
export function businessSourceNeedsAppId(service: BusinessSourceService): boolean {
  return (BUSINESS_APP_ID_SOURCE_SERVICES as readonly string[]).includes(service);
}

/**
 * AppsFlyer's Aggregate Pull reports use UTC days when no time zone is asked for (fact D1), so its days are UTC days,
 * like the Apple rows of the device. The pull's yesterday and windows of an AppsFlyer source are taken in this zone.
 */
export const BUSINESS_APPSFLYER_REPORT_TIME_ZONE = "UTC";

/**
 * "Dene" on an AppsFlyer source: its one-day report uses the per-minute bucket (one call a minute per app and report,
 * fact S7), so one test per source and minute.
 */
export const BUSINESS_APPSFLYER_TESTS_PER_MINUTE = 1;

/** The channels of an attribution row; a row without a channel (null) is organic. */
export const BUSINESS_ATTRIBUTION_CHANNELS = BUSINESS_AD_CHANNELS;
export type BusinessAttributionChannel = BusinessAdChannel;

/** Campaigns `GET /attribution` lists per product and channel (by installs, then cost). */
export const BUSINESS_ATTRIBUTION_TOP_CAMPAIGNS = 5;
