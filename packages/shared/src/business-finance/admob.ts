/**
 * Fork (finance): AdMob as a server-pull source of in-app ad income (doc/business-finance.md §8.10): what the screens and
 * the server share. One source per app, named by the AdMob app id the owner types when adding it; the report day
 * boundary; the Google OAuth scope Finance asks for. The protocol itself (URLs, the report body, the token exchange)
 * stays with the server provider (`server/src/services/business-finance/providers/`). Public through
 * `../business-finance.ts`.
 */

/** An AdMob app id: `ca-app-pub-<publisher digits>~<app digits>`, as AdMob shows it under App settings. */
export const BUSINESS_ADMOB_APP_ID_PATTERN = /^ca-app-pub-[0-9]{1,20}~[0-9]{1,20}$/;
/** Longest id the pattern allows (`ca-app-pub-` + 20 digits + `~` + 20 digits). */
export const BUSINESS_ADMOB_APP_ID_MAX_LENGTH = 52;

/** Whether a typed value is an AdMob app id (`ca-app-pub-…~…`). */
export function isAdmobAppId(value: unknown): value is string {
  return typeof value === "string" && value.length <= BUSINESS_ADMOB_APP_ID_MAX_LENGTH && BUSINESS_ADMOB_APP_ID_PATTERN.test(value);
}

/** The publisher id of an app id (`ca-app-pub-123~456` → `pub-123`), the AdMob account the reports are read from. */
export function admobPublisherId(appId: string): string | null {
  if (!isAdmobAppId(appId)) return null;
  return `pub-${appId.slice("ca-app-pub-".length, appId.indexOf("~"))}`;
}

/**
 * AdMob computes finalized earnings and payments in America/Los_Angeles, and its report API accepts only that zone, so
 * an AdMob source's days are Los Angeles days: the pull's yesterday, its windows and the rows' days are taken there.
 */
export const BUSINESS_ADMOB_REPORT_TIME_ZONE = "America/Los_Angeles";

/** The one Google scope Finance asks for: AdMob reports, the publisher id, its zone and currency (narrower than readonly). */
export const BUSINESS_ADMOB_OAUTH_SCOPE = "https://www.googleapis.com/auth/admob.report";

/** A Google OAuth web client id as the Cloud console shows it (`…apps.googleusercontent.com`). */
export const BUSINESS_GOOGLE_CLIENT_ID_PATTERN = /^[A-Za-z0-9._-]{1,150}\.apps\.googleusercontent\.com$/;
/** A pending "Google'a bağlan" lives this long, once (doc §8.10.2). */
export const BUSINESS_GOOGLE_OAUTH_STATE_TTL_MS = 10 * 60_000;

/**
 * Where "Google'a bağlan" ended (doc §8.10.2): the callback sends the owner back to the source's key page with
 * `?google=<result>`, and the page says what happened. `connected`: the credentials are in the vault (run "Dene" next);
 * `state_invalid`: the sign-in is unknown, used or older than 10 minutes; `owner_required`: another person, or the owner
 * no longer owns the company; `denied`: Google answered with an error (consent refused, for example); `exchange_failed`:
 * Google refused the code; `refresh_token_missing` and `scope_missing`: Google gave no lasting token or not the AdMob
 * report scope (consent again, leaving the scope ticked); `save_failed`: the vault refused the save.
 */
export const BUSINESS_GOOGLE_OAUTH_RESULTS = [
  "connected", "state_invalid", "owner_required", "denied", "exchange_failed", "refresh_token_missing", "scope_missing", "save_failed",
] as const;
export type BusinessGoogleOauthResult = (typeof BUSINESS_GOOGLE_OAUTH_RESULTS)[number];
