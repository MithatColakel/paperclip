/**
 * Fork (finance): zod validators of the Finans API (doc §6): bodies, queries and the device router's bodies. Bodies
 * are strict and parsed inside the handler after the access checks (§5.3). The Adapty field mapping schema is in
 * `adapty.ts`. Public through `../business-finance.ts`.
 */
import { z } from "zod";
import { centsToUnits, normalizeCents } from "../money.js";
import { adaptyFieldMappingSchema } from "./adapty.js";
import { BUSINESS_ADMOB_APP_ID_MAX_LENGTH, BUSINESS_GOOGLE_CLIENT_ID_PATTERN } from "./admob.js";
import { BUSINESS_APPSFLYER_APP_ID_MAX_LENGTH, businessSourceNeedsAppId, isBusinessSourceAppId } from "./appsflyer.js";
import {
  BUSINESS_DIGITALOCEAN_MAX_PROJECTS,
  BUSINESS_DIGITALOCEAN_PROJECT_NAME_MAX_LENGTH,
  businessSourceNeedsProjectNames,
  cleanDigitaloceanProjectNames,
  isBusinessServersRecurringKey,
} from "./digitalocean.js";
import {
  BUSINESS_AREA_CHANNELS, BUSINESS_AREA_RETURN_MEASURES, BUSINESS_AREA_TEMPLATES, BUSINESS_BACKFILL_CHOICES,
  BUSINESS_CASH_SCENARIOS, BUSINESS_CERTAINTIES, BUSINESS_INGEST_LIMITS, BUSINESS_LEDGER_CATEGORIES,
  BUSINESS_LEDGER_CATEGORY_KEYS, BUSINESS_LEDGER_DIRECTIONS, BUSINESS_SCREEN_FILTERS, BUSINESS_SOURCE_SERVICE_KEYS,
  type BusinessDay, type BusinessLedgerCategoryMeta, type BusinessSourceMode,
} from "./constants.js";
import { BUSINESS_DEVICE_BACKFILL_DAYS, BUSINESS_DEVICE_KIT_FAILURE_CODES } from "./device.js";
import { MONTH_PATTERN } from "./internal/days.js";
import { MAJOR_AMOUNT, RATE_TEXT } from "./internal/decimal.js";
import { compareDecimal } from "./money.js";
import { BUSINESS_INCOME_BASES, BUSINESS_REPORTING_CURRENCY } from "./settings.js";
import { addDays, dayDiff, isBusinessDay } from "./time.js";

const uuidSchema = z.string().uuid();
export const businessDaySchema = z.string().refine((value) => isBusinessDay(value), { message: "Use a calendar day as YYYY-MM-DD" });
export const businessMonthSchema = z.string().regex(MONTH_PATTERN, "Use a month as YYYY-MM");
/** Non-negative cents string, normalized to the canonical 7-decimal form. */
export const businessCentsSchema = z
  .string()
  .trim()
  .regex(/^\d{1,17}(?:\.\d{1,7})?$/, "Use a non-negative cents amount such as 2611000.0000000")
  .transform((value) => normalizeCents(value));
/** Signed cents string (a bank balance may be negative), normalized. */
export const businessSignedCentsSchema = z
  .string()
  .trim()
  .regex(/^-?\d{1,17}(?:\.\d{1,7})?$/, "Use a cents amount such as -2611000.0000000")
  .transform((value) => normalizeCents(value));
/** A positive ratio with at most 4 decimals (`numeric(12,4)`). */
export const businessRatioSchema = z
  .string()
  .trim()
  // Fork (finance, phase 2): `abort` keeps the refinement below from parsing text that is not a ratio (zod 4 runs the
  // next check after a failed one by default, and `compareDecimal` throws on "abc", which answered 500 instead of 400).
  .regex(/^\d{1,8}(?:\.\d{1,4})?$/, { message: "Use a ratio such as 1.20 (at most 4 decimals)", abort: true })
  .refine((value) => compareDecimal(value, "0") > 0, { message: "The ratio must be above 0" });
export const businessCurrencySchema = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use an ISO 4217 currency code such as USD");
/** Checked with Intl in the service (422 `invalid_time_zone`). */
export const businessTimeZoneSchema = z.string().trim().min(1).max(64);
const isoDateTimeSchema = z.string().datetime({ offset: true });
export const businessExternalIdSchema = z.string().regex(/^[A-Za-z0-9._:-]{1,64}$/, "Use 1-64 letters, digits, '.', '_', ':' or '-'");
export const businessCountrySchema = z.string().regex(/^[A-Z]{2}$/, "Use an ISO 3166-1 alpha-2 country code");
export const businessAreaKeySchema = z.string().trim().regex(/^[a-z0-9][a-z0-9-]{0,59}$/, "Use lower-case letters, digits and dashes (max 60)");
/** `{}` bodies (enable, disable, test, pull-now, provider-done, recheck, cancel, archive, close, dismiss). */
export const businessFinanceEmptyBodySchema = z.object({}).strict();
/** `?month=`; defaults to the current month in the finance time zone. */
export const businessMonthQuerySchema = z.object({ month: businessMonthSchema.optional() });
export type BusinessMonthQuery = z.infer<typeof businessMonthQuerySchema>;

// §6.2.2 settings
export const businessCashSettingsSchema = z
  .object({
    storePayoutLagDays: z.number().int().min(0).max(120).optional(),
    inAppAdsPayoutMonthsLater: z.number().int().min(0).max(6).optional(),
    inAppAdsPayoutDay: z.number().int().min(1).max(31).optional(),
  })
  .strict();
export type BusinessCashSettings = z.infer<typeof businessCashSettingsSchema>;
export const businessFinanceSettingsUpdateSchema = z
  .object({
    /** Fixed to USD (plan §11 item 4): another value answers 422 `reporting_currency_fixed` in the service. */
    reportingCurrency: z.string().trim().max(10).optional(),
    timeZone: businessTimeZoneSchema.optional(),
    incomeBasis: z.enum(BUSINESS_INCOME_BASES).optional(),
    includeSalaries: z.boolean().optional(),
    includeFixedCosts: z.boolean().optional(),
    verdictDays: z.union([z.literal(30), z.literal(45), z.literal(60)]).optional(),
    verdictProfitableMin: businessRatioSchema.optional(),
    /** The service checks the merged thresholds with `businessVerdictThresholdsValid` (422 `thresholds_invalid`). */
    verdictBorderlineMin: businessRatioSchema.optional(),
    earlyAgeDays: z.number().int().min(1).max(365).optional(),
    earlySpendMinCents: businessCentsSchema.optional(),
    budgetWarnPercent: z.number().int().min(1).max(100).optional(),
    budgetWarnEnabled: z.boolean().optional(),
    overrunCardsEnabled: z.boolean().optional(),
    lateSourceWarningEnabled: z.boolean().optional(),
    stopCardSuggestionsEnabled: z.boolean().optional(),
    /**
     * Fork (finance) plan 2026-12-04 Faz 2 (K2, K8): the 1-year target (1.00–10.00) and the keep / stop probabilities
     * (whole percents, stop below keep; 422 `forecast_thresholds_invalid` on the merged values).
     */
    forecastTargetRatio: businessRatioSchema.optional(),
    forecastKeepPercent: z.number().int().min(2).max(99).optional(),
    forecastStopPercent: z.number().int().min(1).max(98).optional(),
    /** Same-company, non-terminated agents (422 `agent_not_in_company`). */
    agentReaderIds: z.array(uuidSchema).max(20).optional(),
    /**
     * Fork (finance campaign chat, owner 2026-12-03): "Kampanya sorumlusu", a same-company non-terminated agent (422
     * `agent_not_in_company`); null = the lead agent of the room that decides `marketing`.
     */
    campaignAgentId: uuidSchema.nullable().optional(),
    targetConfirmed: z.literal(true).optional(),
    cashSettings: businessCashSettingsSchema.optional(),
    /** The device kit the owner expects (phase0-facts: Ayarlar "Cihaz aracı: sürüm ve SHA-256"); null clears it. */
    deviceKitVersion: z.string().trim().min(1).max(40).nullable().optional(),
    /** 64 hex characters; the service stores it lower-case. */
    deviceKitSha256: z.string().trim().regex(/^[0-9a-fA-F]{64}$/).nullable().optional(),
  })
  .strict();
export type BusinessFinanceSettingsUpdate = z.infer<typeof businessFinanceSettingsUpdateSchema>;

// §6.2.4–§6.2.5 sources and key entry
/**
 * Fork (finance) DigitalOcean (doc §8.11): the DigitalOcean project names a source books (1 to 10, each 1 to 175
 * characters as DigitalOcean spells them; `cleanDigitaloceanProjectNames` trims, keeps NFC and drops duplicates).
 */
const digitaloceanProjectNamesSchema = z
  .array(z.string().max(BUSINESS_DIGITALOCEAN_PROJECT_NAME_MAX_LENGTH * 2))
  .min(1)
  .max(BUSINESS_DIGITALOCEAN_MAX_PROJECTS)
  .transform((values, ctx) => {
    const names = cleanDigitaloceanProjectNames(values);
    if (names === null) {
      ctx.addIssue({ code: "custom", message: `Name 1 to ${BUSINESS_DIGITALOCEAN_MAX_PROJECTS} DigitalOcean projects, each 1 to ${BUSINESS_DIGITALOCEAN_PROJECT_NAME_MAX_LENGTH} characters on one line` });
      return z.NEVER;
    }
    return names;
  });
/** Fork (finance) DigitalOcean (doc §8.11): the manual recurring invoice the source replaces, a `servers:` key, or null. */
const replacedRecurringKeySchema = z
  .string()
  .trim()
  .refine((value) => isBusinessServersRecurringKey(value), { message: "Use a servers recurring key such as servers:digitalocean" });
export const businessSourceCreateSchema = z
  .object({
    /** Services not creatable in the shipped phase answer 422 `service_not_available` (`isBusinessSourceServiceCreatable`). */
    service: z.enum(BUSINESS_SOURCE_SERVICE_KEYS),
    /**
     * The product. Fork (finance) DigitalOcean (doc §8.11): optional for a DigitalOcean source only (none = the company's
     * shared cost, "Ortak"); every other service needs it.
     */
    projectId: uuidSchema.optional(),
    name: z.string().trim().min(1).max(80).optional(),
    /**
     * Fork (finance) AppsFlyer (doc §8.9): the app id (`id` + the App Store number), required for an AppsFlyer source and
     * refused for every other one; it never changes afterwards (`PATCH /sources` has no such field). Fork (finance) AdMob
     * (doc §8.10): an AdMob source names its AdMob app (`ca-app-pub-…~…`) the same way.
     */
    appId: z.string().trim().max(BUSINESS_ADMOB_APP_ID_MAX_LENGTH).optional(),
    /** Fork (finance) DigitalOcean (doc §8.11): required for a DigitalOcean source, refused for every other one. */
    projectNames: digitaloceanProjectNamesSchema.optional(),
    /** Fork (finance) DigitalOcean (doc §8.11): default `servers:digitalocean`; null = the source replaces no invoice. */
    replacesRecurringKey: replacedRecurringKeySchema.nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const needsAppId = businessSourceNeedsAppId(value.service);
    if (needsAppId && value.appId === undefined) {
      ctx.addIssue({ code: "custom", path: ["appId"], message: `${value.service} sources need the app id` });
    }
    if (!needsAppId && value.appId !== undefined) {
      ctx.addIssue({ code: "custom", path: ["appId"], message: `${value.service} sources take no app id` });
    }
    if (needsAppId && value.appId !== undefined && value.service === "appsflyer" && value.appId.length > BUSINESS_APPSFLYER_APP_ID_MAX_LENGTH) {
      ctx.addIssue({ code: "custom", path: ["appId"], message: "Use the app id as AppsFlyer names it: id followed by the App Store number" });
    } else if (needsAppId && value.appId !== undefined && !isBusinessSourceAppId(value.service, value.appId)) {
      ctx.addIssue({
        code: "custom",
        path: ["appId"],
        message: value.service === "admob"
          ? "Use the AdMob app id as AdMob shows it: ca-app-pub-<digits>~<digits>"
          : "Use the app id as AppsFlyer names it: id followed by the App Store number",
      });
    }
    const needsProjects = businessSourceNeedsProjectNames(value.service);
    if (needsProjects && value.projectNames === undefined) {
      ctx.addIssue({ code: "custom", path: ["projectNames"], message: `${value.service} sources need the DigitalOcean project names` });
    }
    if (!needsProjects && value.projectNames !== undefined) {
      ctx.addIssue({ code: "custom", path: ["projectNames"], message: `${value.service} sources take no project names` });
    }
    if (!needsProjects && value.replacesRecurringKey !== undefined) {
      ctx.addIssue({ code: "custom", path: ["replacesRecurringKey"], message: `${value.service} sources replace no recurring invoice` });
    }
    if (!needsProjects && value.projectId === undefined) {
      ctx.addIssue({ code: "custom", path: ["projectId"], message: `${value.service} sources need the product` });
    }
  });
export type BusinessSourceCreateBody = z.infer<typeof businessSourceCreateSchema>;
export const businessSourceUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    /** 04:00–10:59 in the finance time zone (never hits a DST gap). */
    pullLocalTime: z.string().regex(/^(0[4-9]|10):[0-5][0-9]$/, "Use a time from 04:00 to 10:59").optional(),
    lateAfterHours: z.number().int().min(1).max(744).optional(),
    expectedAccountCount: z.number().int().min(1).max(20).optional(),
    /** Adapty sources only (409 `source_wrong_mode` otherwise). */
    fieldMapping: adaptyFieldMappingSchema.optional(),
    expiresAt: isoDateTimeSchema.nullable().optional(),
    resetProviderLocks: z.literal(true).optional(),
    /**
     * Fork (finance) DigitalOcean (doc §8.11): the project names the source books, and the manual recurring invoice it
     * replaces (null = none); DigitalOcean sources only (409 `source_wrong_mode` otherwise).
     */
    projectNames: digitaloceanProjectNamesSchema.optional(),
    replacesRecurringKey: replacedRecurringKeySchema.nullable().optional(),
  })
  .strict();
export type BusinessSourceUpdateBody = z.infer<typeof businessSourceUpdateSchema>;
/**
 * Fork (finance) AdMob (doc §8.10.2): `POST /sources/:id/oauth/google/start`, the owner's own Google Cloud web client.
 * The secret is held in the server's memory for the 10-minute sign-in only and stored in the vault with the refresh token
 * when Google answers; it is never echoed.
 */
export const businessGoogleOauthStartSchema = z
  .object({
    clientId: z.string().trim().max(200).regex(BUSINESS_GOOGLE_CLIENT_ID_PATTERN, "Use the client id ending in .apps.googleusercontent.com"),
    clientSecret: z.string().trim().min(1).max(200).regex(/^\S+$/, "Use the client secret as Google shows it, without spaces"),
  })
  .strict();
export type BusinessGoogleOauthStartBody = z.infer<typeof businessGoogleOauthStartSchema>;
const credentialExpirySchema = isoDateTimeSchema.nullable().optional();
/** Exactly one of a new value (stored in the company vault) or an existing vault secret (§7.3). Never echoed back. */
export const businessSourceConnectSchema = z.union([
  z.object({ credentials: z.object({ value: z.string().trim().min(1).max(20_000) }).strict(), expiresAt: credentialExpirySchema }).strict(),
  z.object({ secretId: uuidSchema, expiresAt: credentialExpirySchema }).strict(),
]);
export type BusinessSourceConnectBody = z.infer<typeof businessSourceConnectSchema>;
export const businessSourceActivateSchema = z.object({ backfill: z.enum(BUSINESS_BACKFILL_CHOICES) }).strict();
export type BusinessSourceActivateBody = z.infer<typeof businessSourceActivateSchema>;
/** `POST /sources/:id/disconnect`; `leak_suspected` revokes device keys with that reason (§7.5). */
export const businessSourceDisconnectSchema = z.object({ reason: z.literal("leak_suspected").optional() }).strict();
export type BusinessSourceDisconnectBody = z.infer<typeof businessSourceDisconnectSchema>;
/**
 * `POST /sources/:id/resend` ("Şu günden yeniden çek", phase 1a since 2026-11-28): read again from `from` to yesterday.
 * Server-pull sources that are connected or in error, and device sources. The server also checks the day: not after
 * yesterday (finance time zone), at most `BUSINESS_INGEST_LIMITS.maxPastDays` days back for a server pull and
 * `BUSINESS_DEVICE_BACKFILL_DAYS` for a device (Apple keeps 88 days of reports); see `businessResendRange`.
 */
export const businessSourceResendSchema = z.object({ from: businessDaySchema }).strict();
export type BusinessSourceResendBody = z.infer<typeof businessSourceResendSchema>;
/** The days a re-read may start on (yesterday back to the mode's limit); outside it the route answers 400. */
export function businessResendRange(mode: BusinessSourceMode, asOf: BusinessDay): { min: BusinessDay; max: BusinessDay } {
  const maxPastDays = mode === "device_push" ? BUSINESS_DEVICE_BACKFILL_DAYS : BUSINESS_INGEST_LIMITS.maxPastDays;
  return { min: addDays(asOf, 1 - maxPastDays), max: asOf };
}

// §6.2.6 and §9 device setup and the device router
export const businessDeviceSetupStartSchema = z
  .object({ agentId: uuidSchema, environmentId: uuidSchema, restart: z.boolean().optional() })
  .strict();
export type BusinessDeviceSetupStartBody = z.infer<typeof businessDeviceSetupStartSchema>;
const deviceKitNameSchema = z.string().trim().min(1).max(40);
const deviceKitVersionSchema = z.string().trim().min(1).max(40);
const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/, "Use 64 lower-case hex characters");
const deviceKitSchema = z.object({ name: deviceKitNameSchema, version: deviceKitVersionSchema, sha256: sha256HexSchema }).strict();
/** SPKI PEM of an EC prime256v1 public key; parsed with `createPublicKey` on the server (§9.3). */
const publicKeyPemSchema = z.string().min(1).max(20_000);
/** `POST /device-setups/:id/report` (§9.3): public keys only; the server's secret detector refuses anything else. */
export const businessDeviceReportSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("keys"),
      kit: deviceKitSchema,
      providerPublicKeyPem: publicKeyPemSchema,
      providerKeyReused: z.boolean(),
      devicePublicKeyPem: publicKeyPemSchema,
    })
    .strict(),
  z.object({ kind: z.literal("failure"), kit: deviceKitSchema, code: z.enum(BUSINESS_DEVICE_KIT_FAILURE_CODES) }).strict(),
]);
export type BusinessDeviceReportBody = z.infer<typeof businessDeviceReportSchema>;
/**
 * `POST /device/check` (§9.5): the scope proof only — `kit`, `scope` and `credentialExpiresAt`. Strict, so any other
 * field (an `egress` block, a provider id) gets 400: there is no exit-address check (owner, 2026-11-15).
 * `readOk` comes first (board decision, 2026-11-28): after a failed read the kit sends what it read before the failure
 * and 0, `[]` or null for the rest, so every other scope field is nullish and such a body is answered `read_failed`,
 * never 400. A scope that did read (`readOk: true`) carries `accountCount`, `roles` and `campaignsSeen`. `currency`,
 * `timeZone` (the provider account's own zone; the report-day lock comes from ingest) and `credentialExpiresAt` may be
 * null or left out.
 */
export const businessDeviceCheckSchema = z
  .object({
    kit: z.object({ name: deviceKitNameSchema, version: deviceKitVersionSchema, sha256: sha256HexSchema.optional() }).strict(),
    scope: z
      .object({
        accountCount: z.number().int().min(0).max(1_000).nullish(),
        roles: z.array(z.string().trim().min(1).max(100)).max(50).nullish(),
        readOk: z.boolean(),
        campaignsSeen: z.number().int().min(0).max(1_000_000).nullish(),
        currency: businessCurrencySchema.nullish(),
        timeZone: businessTimeZoneSchema.nullish(),
      })
      .strict()
      .superRefine((scope, ctx) => {
        if (!scope.readOk) return;
        for (const field of ["accountCount", "roles", "campaignsSeen"] as const) {
          if (scope[field] === null || scope[field] === undefined) {
            ctx.addIssue({ code: "custom", path: [field], message: "A scope that read (readOk: true) carries this field" });
          }
        }
      }),
    /** The Apple client secret's expiry (≤ 180 days), or null (or left out) when the kit renews it itself. */
    credentialExpiresAt: isoDateTimeSchema.nullable().default(null),
  })
  .strict();
export type BusinessDeviceCheckBody = z.infer<typeof businessDeviceCheckSchema>;
/**
 * `POST /device/ingest` (§9.6). Window and per-row day rules are checked by the batch writer (422 `ingest_rows_invalid`).
 * `accountTimeZone` is the time zone of the report's days (the kit asks Apple for UTC days and sends "UTC"); the
 * window is whole days of that zone.
 */
export const businessDeviceIngestSchema = z
  .object({
    batchKey: uuidSchema,
    window: z.object({ from: businessDaySchema, to: businessDaySchema }).strict(),
    currency: businessCurrencySchema,
    accountTimeZone: businessTimeZoneSchema,
    rows: z
      .array(
        z
          .object({
            day: businessDaySchema,
            campaignId: businessExternalIdSchema,
            campaignName: z.string().trim().min(1).max(200).optional(),
            /** ISO 3166-1 alpha-2, or null for Apple's unknown country. */
            country: businessCountrySchema.nullable().default(null),
            /** Non-negative decimal in `currency`; becomes `majorToCents(spend)`. */
            spend: z.string().regex(MAJOR_AMOUNT, "Use a non-negative decimal amount such as 44.10"),
            impressions: z.number().int().min(0).optional(),
            taps: z.number().int().min(0),
            /** Apple's total installs (`total_installs`: tap + view installs) → measure `ad_installs`. */
            installs: z.number().int().min(0),
            /** Apple's tap installs (`tap_installs`) → measure `ad_tap_installs`; the funnel's tap → install step uses it when present. */
            tapInstalls: z.number().int().min(0).optional(),
          })
          .strict(),
      ),
    // No row or campaign cap here (a zod refusal is a 400 without `code`): the 2 MB body limit (413
    // `device_body_too_large`) bounds both lists, and the batch writer's caps (`BUSINESS_INGEST_LIMITS.deviceRows`, which
    // never binds before the body limit, and `campaignRows`) refuse more with 422 `ingest_rows_invalid` (reason
    // `too_many_rows`, list `rows` or `campaigns`).
    campaigns: z
      .array(z.object({ campaignId: businessExternalIdSchema, name: z.string().trim().min(1).max(200), status: z.string().trim().min(1).max(40).optional() }).strict())
      .default([]),
    /**
     * Fork (finance campaign panel, owner 2026-12-03): Apple Ads keyword numbers of the window's days (a kit that sends
     * keywords: growth-pull 1.3.0 or later). Absent = the batch leaves the source's keyword rows alone; present (even
     * empty) = it replaces them for the window's days, like the campaign rows. Each row belongs to a campaign of
     * `rows`/`campaigns`; `country` may be null (all countries together keeps the body small). Spend is in `currency`.
     */
    keywordRows: z
      .array(
        z
          .object({
            day: businessDaySchema,
            campaignId: businessExternalIdSchema,
            adGroupId: z.string().trim().min(1).max(100),
            adGroupName: z.string().trim().min(1).max(200).optional(),
            keywordId: z.string().trim().min(1).max(100),
            keyword: z.string().trim().min(1).max(200),
            matchType: z.string().trim().min(1).max(20).optional(),
            country: businessCountrySchema.nullable().default(null),
            spend: z.string().regex(MAJOR_AMOUNT, "Use a non-negative decimal amount such as 44.10"),
            impressions: z.number().int().min(0).optional(),
            taps: z.number().int().min(0),
            installs: z.number().int().min(0),
            tapInstalls: z.number().int().min(0).optional(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();
export type BusinessDeviceIngestBody = z.infer<typeof businessDeviceIngestSchema>;
export const businessDeviceRotateSchema = z.object({ newPublicKeyPem: publicKeyPemSchema }).strict();
export type BusinessDeviceRotateBody = z.infer<typeof businessDeviceRotateSchema>;

// §6.3.1 areas
export const businessAreasQuerySchema = z.object({ includeArchived: z.literal("true").optional() });
export type BusinessAreasQuery = z.infer<typeof businessAreasQuerySchema>;
const areaNameSchema = z.string().trim().min(1).max(80);
export const businessAreaCreateSchema = z
  .object({
    name: areaNameSchema,
    channel: z.enum(BUSINESS_AREA_CHANNELS),
    /** null = shared by every product ("İki ürün"). */
    projectId: uuidSchema.nullable(),
    /** Default: a slug of the name; never reused after archive (409 `area_key_taken`). */
    key: businessAreaKeySchema.optional(),
    departmentId: uuidSchema.nullable().optional(),
    /** Default from the channel (`BUSINESS_AREA_DEFAULT_RETURN_MEASURE`). */
    returnMeasure: z.enum(BUSINESS_AREA_RETURN_MEASURES).optional(),
    returnTargetRatio: businessRatioSchema.nullable().optional(),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
  })
  .strict();
export type BusinessAreaCreateBody = z.infer<typeof businessAreaCreateSchema>;
/** Same fields optional; `key` is immutable. */
export const businessAreaUpdateSchema = z
  .object({
    name: areaNameSchema.optional(),
    channel: z.enum(BUSINESS_AREA_CHANNELS).optional(),
    projectId: uuidSchema.nullable().optional(),
    departmentId: uuidSchema.nullable().optional(),
    returnMeasure: z.enum(BUSINESS_AREA_RETURN_MEASURES).optional(),
    returnTargetRatio: businessRatioSchema.nullable().optional(),
    sortOrder: z.number().int().min(0).max(100_000).optional(),
  })
  .strict();
export type BusinessAreaUpdateBody = z.infer<typeof businessAreaUpdateSchema>;
export const businessAreaTemplateSchema = z.object({ template: z.enum(BUSINESS_AREA_TEMPLATES) }).strict();
export type BusinessAreaTemplateBody = z.infer<typeof businessAreaTemplateSchema>;

// §6.3.2 ledger
/** Longest `from`–`to` range of `GET /entries`. */
export const BUSINESS_ENTRIES_MAX_RANGE_DAYS = 92;
const categoryListSchema = z
  .string()
  .trim()
  .min(1)
  .max(400)
  .transform((value) => value.split(",").map((part) => part.trim()).filter((part) => part.length > 0))
  .pipe(z.array(z.enum(BUSINESS_LEDGER_CATEGORY_KEYS)).min(1).max(BUSINESS_LEDGER_CATEGORY_KEYS.length));
export const businessEntriesQuerySchema = z
  .object({
    month: businessMonthSchema.optional(),
    from: businessDaySchema.optional(),
    to: businessDaySchema.optional(),
    direction: z.enum(BUSINESS_LEDGER_DIRECTIONS).optional(),
    /** Replacement and adjustment rows only. */
    corrections: z.literal("true").optional(),
    /** Comma-separated categories. */
    category: categoryListSchema.optional(),
    areaId: uuidSchema.optional(),
    projectId: z.union([uuidSchema, z.literal("shared")]).optional(),
    sourceId: uuidSchema.optional(),
    /** Rows not final yet: `certainty = 'estimated'` or priced with a last-known rate. */
    estimatedOnly: z.literal("true").optional(),
    /** Rows priced with a last-known exchange rate only (`fx_estimated`; the "son bilinen kurla" attention item, review 1b #16). */
    fxEstimatedOnly: z.literal("true").optional(),
    includeVoided: z.literal("true").optional(),
    /** Virtual AI-cost rows from `cost_events`; default true. */
    includeAgentCost: z.enum(["true", "false"]).optional(),
    cursor: z.string().trim().min(1).max(500).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    format: z.literal("csv").optional(),
  })
  .superRefine((value, ctx) => {
    // Zod still runs this after a failed field refinement, so the days are checked before any arithmetic.
    if (value.month && (value.from || value.to)) {
      ctx.addIssue({ code: "custom", path: ["month"], message: "Use month or from/to, not both" });
    }
    if ((value.from === undefined) !== (value.to === undefined)) {
      ctx.addIssue({ code: "custom", path: [value.from ? "to" : "from"], message: "Use from and to together" });
    } else if (isBusinessDay(value.from) && isBusinessDay(value.to)) {
      if (value.from > value.to) ctx.addIssue({ code: "custom", path: ["to"], message: "to must not be before from" });
      else if (dayDiff(value.to, value.from) + 1 > BUSINESS_ENTRIES_MAX_RANGE_DAYS) {
        ctx.addIssue({ code: "custom", path: ["to"], message: `A range covers at most ${BUSINESS_ENTRIES_MAX_RANGE_DAYS} days` });
      }
    }
  });
export type BusinessEntriesQuery = z.infer<typeof businessEntriesQuerySchema>;
export type BusinessEntriesQueryInput = z.input<typeof businessEntriesQuerySchema>;
/**
 * `POST /entries` (strict). The service applies the rules that need rows or settings: manual categories only
 * (422 `category_not_manual`, except a replacement), area rules (`area_required`, `area_channel_mismatch`,
 * `area_not_allowed`), `vendor_required` for recurring rows, the attachment type, `fx_rate_missing`, `month_closed`.
 */
export const businessEntryCreateSchema = z
  .object({
    day: businessDaySchema,
    direction: z.enum(BUSINESS_LEDGER_DIRECTIONS),
    category: z.enum(BUSINESS_LEDGER_CATEGORY_KEYS),
    /** Major units, positive, at most two decimals. */
    amount: z
      .string()
      .trim()
      .regex(/^\d{1,12}(?:\.\d{1,2})?$/, "Use an amount such as 412.00 (at most two decimals)")
      .refine((value) => compareDecimal(value, "0") > 0, { message: "The amount must be above 0" }),
    currency: businessCurrencySchema,
    areaId: uuidSchema.nullable().optional(),
    /** null = shared ("Ortak"). */
    projectId: uuidSchema.nullable().optional(),
    roadmapItemId: uuidSchema.nullable().optional(),
    vendor: z.string().trim().max(120).nullable().optional(),
    note: z.string().trim().max(1000).nullable().optional(),
    certainty: z.enum(BUSINESS_CERTAINTIES),
    recurring: z.boolean().optional(),
    attachmentAssetId: uuidSchema.nullable().optional(),
    /** Phase 3: a manual correction of a closed month. */
    adjustsMonth: businessMonthSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const meta = (BUSINESS_LEDGER_CATEGORIES as Record<string, BusinessLedgerCategoryMeta | undefined>)[value.category];
    if (meta && meta.direction !== value.direction) {
      ctx.addIssue({ code: "custom", path: ["direction"], message: `${value.category} is an ${meta.direction} category` });
    }
  });
export type BusinessEntryCreateBody = z.infer<typeof businessEntryCreateSchema>;
export const businessEntryVoidSchema = z
  .object({ reason: z.string().trim().min(1).max(500), replacement: businessEntryCreateSchema.optional() })
  .strict();
export type BusinessEntryVoidBody = z.infer<typeof businessEntryVoidSchema>;

// §6.3.3 exchange rates
export const businessFxRatesQuerySchema = z.object({
  currency: businessCurrencySchema.optional(),
  from: businessDaySchema.optional(),
  to: businessDaySchema.optional(),
});
export type BusinessFxRatesQuery = z.infer<typeof businessFxRatesQuerySchema>;
export const businessFxRatesSetSchema = z
  .object({
    rates: z
      .array(
        z
          .object({
            day: businessDaySchema,
            currency: businessCurrencySchema.refine((value) => value !== BUSINESS_REPORTING_CURRENCY, { message: "USD needs no rate" }),
            /** USD for one unit of `currency`, > 0, at most 12 decimals. */
            usdPerUnit: z
              .string()
              .trim()
              .regex(RATE_TEXT, "Use a rate such as 0.029 (at most 12 decimals)")
              .refine((value) => compareDecimal(value, "0") > 0, { message: "The rate must be above 0" }),
          })
          .strict(),
      )
      .min(1)
      .max(400),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    if (!Array.isArray(value.rates)) return;
    value.rates.forEach((rate, index) => {
      const key = `${rate.currency}:${rate.day}`;
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["rates", index], message: "One rate per currency and day" });
      seen.add(key);
    });
  });
export type BusinessFxRatesSetBody = z.infer<typeof businessFxRatesSetSchema>;

// §6.3.5 budgets
const budgetReasonSchema = z.string().trim().max(1000);
export const businessBudgetExpectedSchema = z
  .object({
    newSubscribersPerMonth: z.number().int().min(0).max(100_000_000).optional(),
    ratio60Min: businessRatioSchema.optional(),
  })
  .strict();
export const businessBudgetSetSchema = z.object({ amountCents: businessCentsSchema, note: budgetReasonSchema.optional() }).strict();
export type BusinessBudgetSetBody = z.infer<typeof businessBudgetSetSchema>;
function checkBudgetSubject(value: { areaId?: string; roadmapItemId?: string; month?: string }, ctx: z.RefinementCtx): void {
  if ((value.areaId === undefined) === (value.roadmapItemId === undefined)) {
    ctx.addIssue({ code: "custom", path: ["areaId"], message: "Name exactly one of areaId or roadmapItemId" });
  } else if (value.areaId !== undefined && value.month === undefined) {
    ctx.addIssue({ code: "custom", path: ["month"], message: "An area budget needs a month" });
  } else if (value.roadmapItemId !== undefined && value.month !== undefined) {
    ctx.addIssue({ code: "custom", path: ["month"], message: "A campaign budget has no month" });
  }
}
export const businessBudgetDraftSchema = z
  .object({
    areaId: uuidSchema.optional(),
    roadmapItemId: uuidSchema.optional(),
    month: businessMonthSchema.optional(),
    amountCents: businessCentsSchema,
    /** An agent's text may hold no digit (422 `reason_has_numbers`, H2). */
    reason: budgetReasonSchema.optional(),
    expected: businessBudgetExpectedSchema.optional(),
  })
  .strict()
  .superRefine(checkBudgetSubject);
export type BusinessBudgetDraftBody = z.infer<typeof businessBudgetDraftSchema>;
export const businessBudgetCopyMonthSchema = z
  .object({ fromMonth: businessMonthSchema, toMonth: businessMonthSchema })
  .strict()
  .refine((value) => value.fromMonth !== value.toMonth, { message: "Copy to another month", path: ["toMonth"] });
export type BusinessBudgetCopyMonthBody = z.infer<typeof businessBudgetCopyMonthSchema>;
export const businessBudgetRequestSchema = z
  .object({
    areaId: uuidSchema.optional(),
    roadmapItemId: uuidSchema.optional(),
    /** Required with areaId: the current or a later month (422 `budget_month_past`). */
    month: businessMonthSchema.optional(),
    amountCents: businessCentsSchema.refine((value) => centsToUnits(value) > 0n, { message: "The amount must be above 0" }),
    reason: z.string().trim().min(1).max(1000),
    /** Ad campaigns of the area that receive the increase (422 `campaign_not_in_area`); none for a campaign budget. */
    campaignIds: z.array(uuidSchema).max(20).optional(),
    expected: businessBudgetExpectedSchema.optional(),
    fromDraftId: uuidSchema.optional(),
  })
  .strict()
  .superRefine(checkBudgetSubject)
  // Fork (finance, phase-2 integration): a Paperclip campaign's own budget pays for its preparation; no ad campaign
  // receives it (ad spend has its area's budget), so a campaign request names none.
  .superRefine((value, ctx) => {
    if (value.roadmapItemId !== undefined && (value.campaignIds?.length ?? 0) > 0) {
      ctx.addIssue({ code: "custom", path: ["campaignIds"], message: "A campaign budget request names no ad campaigns" });
    }
  });
export type BusinessBudgetRequestBody = z.infer<typeof businessBudgetRequestSchema>;
export const businessBudgetOverrunSchema = z.object({ areaId: uuidSchema, month: businessMonthSchema }).strict();
export type BusinessBudgetOverrunBody = z.infer<typeof businessBudgetOverrunSchema>;
/** Phase 2 `PUT /budgets/campaigns/:roadmapItemId` (direct approval by the owner). */
export const businessCampaignBudgetSetSchema = z
  .object({ amountCents: businessCentsSchema, targetRatio: businessRatioSchema.nullable().optional(), note: budgetReasonSchema.optional() })
  .strict();
export type BusinessCampaignBudgetSetBody = z.infer<typeof businessCampaignBudgetSetSchema>;

// §6.3.6 connection requests
export const businessConnectionRequestSchema = z
  .object({
    /** "adapty" or "apple_ads" today; others answer 422 `service_not_available`. */
    service: z.enum(BUSINESS_SOURCE_SERVICE_KEYS),
    projectId: uuidSchema,
    /** No digits (422 `reason_has_numbers`, H2). */
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export type BusinessConnectionRequestBody = z.infer<typeof businessConnectionRequestSchema>;
/**
 * Fork (finance, owner request 2026-11-30): a person's connection request, the same route from a marketing decider
 * (doc §6.3.6, §7.6). The product may be left out: the owner picks it when adding the source. The reason is the
 * person's own note. Agents keep `businessConnectionRequestSchema` (product required, no number in the reason).
 */
export const businessConnectionAskSchema = z
  .object({
    service: z.enum(BUSINESS_SOURCE_SERVICE_KEYS),
    projectId: uuidSchema.optional(),
    reason: z.string().trim().max(300).optional(),
  })
  .strict();
export type BusinessConnectionAskBody = z.infer<typeof businessConnectionAskSchema>;

// §6.4 phase 2
/** `GET /returns` and `GET /returns/campaigns/:id`: the month, and (list only) the product and area filters of the rows. */
export const businessReturnsQuerySchema = z.object({
  month: businessMonthSchema.optional(),
  projectId: uuidSchema.optional(),
  areaId: uuidSchema.optional(),
});
export type BusinessReturnsQuery = z.infer<typeof businessReturnsQuerySchema>;
/**
 * Fork (finance) plan 2026-12-04 Faz 4 (§4.12 of the plan): `GET /returns/forecast/proposal`: a new campaign's outlook
 * from its country's behaviour. `cpiCents` (the expected cost of an install) defaults to the country's campaigns' last 30
 * days, else the product's; `spendCents` is the planned 30-day budget (default 1 000 $).
 */
export const businessForecastProposalQuerySchema = z.object({
  projectId: uuidSchema,
  country: z.string().trim().regex(/^[A-Za-z]{2}$/).transform((value) => value.toUpperCase()).optional(),
  cpiCents: businessCentsSchema.optional(),
  spendCents: businessCentsSchema.optional(),
});
export type BusinessForecastProposalQuery = z.infer<typeof businessForecastProposalQuerySchema>;
/** Fork (finance campaign panel): the longest install-day window a person can pick. */
export const BUSINESS_RETURN_DETAIL_MAX_WINDOW_DAYS = 366;
/**
 * Fork (finance campaign panel, owner 2026-12-03 "zaman aralığı lazım"): `GET /returns/campaigns/:id` and its
 * `/keywords`: the month (funnel and countries) plus the install days the curve, the days and the keywords count
 * (`from` and `to` together, `from` ≤ `to`, at most 366 days; a `to` after the last complete day stops there).
 */
export const businessReturnDetailQuerySchema = z
  .object({
    month: businessMonthSchema.optional(),
    projectId: uuidSchema.optional(),
    areaId: uuidSchema.optional(),
    from: businessDaySchema.optional(),
    to: businessDaySchema.optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.from === undefined) !== (value.to === undefined)) {
      ctx.addIssue({ code: "custom", path: ["from"], message: "Send from and to together" });
      return;
    }
    if (value.from === undefined || value.to === undefined) return;
    if (value.from > value.to) {
      ctx.addIssue({ code: "custom", path: ["from"], message: "from must not be after to" });
      return;
    }
    const days = (Date.parse(`${value.to}T00:00:00Z`) - Date.parse(`${value.from}T00:00:00Z`)) / 86_400_000 + 1;
    if (days > BUSINESS_RETURN_DETAIL_MAX_WINDOW_DAYS) {
      ctx.addIssue({ code: "custom", path: ["to"], message: `Pick at most ${BUSINESS_RETURN_DETAIL_MAX_WINDOW_DAYS} days` });
    }
  });
export type BusinessReturnDetailQuery = z.infer<typeof businessReturnDetailQuerySchema>;
/** Fork (finance) AppsFlyer (doc §8.9): `GET /attribution?month=` (default: the current month of the finance time zone). */
export const businessAttributionQuerySchema = z.object({ month: businessMonthSchema.optional() }).strict();
export type BusinessAttributionQuery = z.infer<typeof businessAttributionQuerySchema>;
export const businessCampaignsQuerySchema = z.object({ sourceId: uuidSchema.optional(), unmapped: z.literal("true").optional() });
export type BusinessCampaignsQuery = z.infer<typeof businessCampaignsQuerySchema>;
export const businessCampaignUpdateSchema = z
  .object({
    areaId: uuidSchema.nullable().optional(),
    roadmapItemId: uuidSchema.nullable().optional(),
    brandSearch: z.boolean().optional(),
    /** Owner only; null = the external id (to confirm with VPN-1294). */
    attributionKey: z.string().trim().min(1).max(200).nullable().optional(),
  })
  .strict();
export type BusinessCampaignUpdateBody = z.infer<typeof businessCampaignUpdateSchema>;
export const businessCampaignStopSchema = z.object({ campaignId: uuidSchema }).strict();
export type BusinessCampaignStopBody = z.infer<typeof businessCampaignStopSchema>;
export const businessCampaignMoneySettingsSchema = z
  .object({
    targetRatio: businessRatioSchema.nullable().optional(),
    /** Replaces the set (≤ 10); each source must be an Adapty source of this company. */
    screens: z
      .array(
        z
          .object({
            sourceId: uuidSchema,
            filter: z.enum(BUSINESS_SCREEN_FILTERS),
            externalId: businessExternalIdSchema,
            label: z.string().trim().min(1).max(80),
          })
          .strict(),
      )
      .max(10)
      // Fork (finance, phase 2): one entry per source and screen id; a source keeps one screen row per id, whatever its filter.
      .superRefine((screens, ctx) => {
        const seen = new Set<string>();
        screens.forEach((screen, index) => {
          const key = `${screen.sourceId.toLowerCase()}:${screen.externalId}`;
          if (seen.has(key)) ctx.addIssue({ code: "custom", path: [index, "externalId"], message: "Name each screen of a source once" });
          seen.add(key);
        });
      })
      .optional(),
  })
  .strict();
export type BusinessCampaignMoneySettingsBody = z.infer<typeof businessCampaignMoneySettingsSchema>;

// §6.5 phase 3
export const businessMonthReopenSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
export type BusinessMonthReopenBody = z.infer<typeof businessMonthReopenSchema>;
export const businessCashQuerySchema = z.object({ month: businessMonthSchema.optional(), scenario: z.enum(BUSINESS_CASH_SCENARIOS).optional() });
export type BusinessCashQuery = z.infer<typeof businessCashQuerySchema>;
export const businessCashBalanceSchema = z.object({ amountCents: businessSignedCentsSchema, day: businessDaySchema }).strict();
export type BusinessCashBalanceBody = z.infer<typeof businessCashBalanceSchema>;
