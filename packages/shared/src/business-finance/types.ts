/**
 * Fork (finance): response types of the phase 1a routes (doc §6.2: access, settings, sources, key entry, device
 * setup and the device router) and the batch writer's normalized shape (§6.6). Phase 1b–3 responses are in
 * `types-views.ts`. Public through `../business-finance.ts`.
 */
import type {
  BusinessAcquisition, BusinessCents, BusinessCohortScope, BusinessDay, BusinessFinanceFeatures, BusinessFinanceRole,
  BusinessFinanceTab, BusinessLedgerCategory, BusinessMeasureMetric, BusinessMonth, BusinessRatio,
  BusinessSecretOptionBlockedReason, BusinessSecretOrigin, BusinessSourceConnectionState, BusinessSourceDisplayStatus,
  BusinessSourceErrorCode, BusinessSourceMode, BusinessSourceService, BusinessSubscriptionKind,
} from "./constants.js";
import type { BusinessAttributionChannel } from "./appsflyer.js";
import type { BusinessGoogleOauthResult } from "./admob.js";
import type {
  BUSINESS_DEVICE_BACKFILL_DAYS, BUSINESS_DEVICE_SCHEDULE_UTC, BusinessDeviceAvailability,
  BusinessDeviceCandidateBlockedReason, BusinessDeviceCheckCode, BusinessDeviceSetupState, BusinessDeviceSetupStep,
  BusinessDeviceStepNote, BusinessDeviceStepState, BusinessSourceKeyState,
} from "./device.js";
import type { BusinessCashSettings } from "./schemas.js";
import type { BUSINESS_REPORTING_CURRENCY, BusinessIncomeBasis, BusinessVerdictDays } from "./settings.js";

// ---------------------------------------------------------------------------
// §6.2 Responses: module, settings, sources, key entry and the device channel
// ---------------------------------------------------------------------------

/** `GET /access` (§6.2.1). */
export interface BusinessFinanceAccess {
  enabled: boolean;
  role: BusinessFinanceRole;
  /** Owner: every built tab; marketing decider: budget (+ returns); others: []. */
  tabs: BusinessFinanceTab[];
  can: { setBudget: boolean; requestBudget: boolean; draftBudget: boolean; mapCampaigns: boolean; openOverrunCard: boolean; openStopCard: boolean };
  /** Null for role `none` and for agents. */
  counts: { areasOver: number; sourcesNeedingAttention: number; openStopCards: number } | null;
  features: BusinessFinanceFeatures;
}

/** `GET /settings` (§6.2.2): every column of `business_finance_settings` in camelCase plus the setup state. */
export interface BusinessFinanceSettings {
  companyId: string;
  enabledAt: string | null;
  enabledByUserId: string | null;
  reportingCurrency: typeof BUSINESS_REPORTING_CURRENCY;
  timeZone: string;
  incomeBasis: BusinessIncomeBasis;
  includeSalaries: boolean;
  includeFixedCosts: boolean;
  verdictDays: BusinessVerdictDays;
  verdictProfitableMin: BusinessRatio;
  verdictBorderlineMin: BusinessRatio;
  earlyAgeDays: number;
  earlySpendMinCents: BusinessCents;
  budgetWarnPercent: number;
  budgetWarnEnabled: boolean;
  overrunCardsEnabled: boolean;
  lateSourceWarningEnabled: boolean;
  stopCardSuggestionsEnabled: boolean;
  /** Fork (finance) plan 2026-12-04 Faz 2 (K2, K8): the 1-year target and the keep / stop probabilities (§4.12). */
  forecastTargetRatio: BusinessRatio;
  forecastKeepPercent: number;
  forecastStopPercent: number;
  agentReaderIds: string[];
  /**
   * Fork (finance campaign chat, owner 2026-12-03): the agent chosen as "Kampanya sorumlusu"; null = the lead agent of
   * the room that decides `marketing` (see `campaignAgent` for the one in effect).
   */
  campaignAgentId: string | null;
  targetConfirmedAt: string | null;
  cashSettings: BusinessCashSettings;
  cashBalanceCents: BusinessCents | null;
  cashBalanceDay: BusinessDay | null;
  cashBalanceEnteredByUserId: string | null;
  /** The device kit the owner expects; a setup report that differs shows a warning (never a block). */
  deviceKitVersion: string | null;
  deviceKitSha256: string | null;
  /** Null while the company has no row yet (it reads as the defaults). */
  createdAt: string | null;
  updatedAt: string | null;
  /**
   * Kurulum's steps (§6.2.2). Fork (finance, owner request 2026-11-30): connecting a source is optional, so the sources
   * step waits only on `sourcesWaiting`: pull and device sources whose connection was started and does not work yet
   * (stored `setting_up` or `error`); a source never connected (`not_connected`) holds nothing up.
   */
  setup: { areas: boolean; sourcesConnected: number; sourcesTotal: number; sourcesWaiting: number; budget: boolean; target: boolean };
  agentReaders: Array<{ id: string; name: string; status: string }>;
  /** Fork (finance campaign chat): the campaign agent in effect, with where it comes from; null = none. */
  campaignAgent: BusinessCampaignAgentView | null;
}

/**
 * Fork (finance campaign chat, owner 2026-12-03): the agent people talk to about an ad campaign. `setting` = chosen in
 * Finans › Ayarlar; `marketing_room_lead` = the lead agent of the room that decides `marketing` (no choice made).
 */
export interface BusinessCampaignAgentView {
  id: string;
  name: string;
  status: string;
  source: "setting" | "marketing_room_lead";
  /** The room's name when `source` is `marketing_room_lead`. */
  roomName: string | null;
}

export type BusinessSourceSchedule =
  | { kind: "server_daily"; localTime: string; timeZone: string }
  | { kind: "device_daily"; utcTime: typeof BUSINESS_DEVICE_SCHEDULE_UTC }
  | { kind: "manual_monthly" }
  | { kind: "continuous" };

/** One source card (`GET /sources`, §6.2.4). Never carries a secret value. */
export interface BusinessSourceView {
  id: string;
  key: string;
  name: string;
  mode: BusinessSourceMode;
  service: BusinessSourceService;
  projectId: string | null;
  projectName: string | null;
  /**
   * Computed at read time (§7.2). A device source a failed re-check stopped reads `error` with the check's code in
   * `statusCode` (`scope_too_broad`, `account_count`, or `read_failed` as the latest code of a stopped key); a
   * connected device source with a `read_failed` warning stays `connected` (or late, expiring) with that code.
   */
  displayStatus: BusinessSourceDisplayStatus;
  statusCode: string | null;
  message: string | null;
  /**
   * Server-pull sources only. Fork (finance, review 1a D7) `testedVersionMatches`: true while the stored passing "Dene"
   * (`lastTestOkAt`) read the key's current vault version, false once the key was rotated on the vault page after it
   * (test again before "Geçmişi doldur", which refuses with `source_not_tested`), null without a stored pass. Always
   * sent (required since review 1a decision 9).
   */
  secret: {
    configured: boolean;
    origin: BusinessSecretOrigin | null;
    latestVersion: number | null;
    lastRotatedAt: string | null;
    testedVersionMatches: boolean | null;
  } | null;
  expiresAt: string | null;
  expiresInDays: number | null;
  schedule: BusinessSourceSchedule;
  lastSuccessAt: string | null;
  lastDataDay: BusinessDay | null;
  nextPullAt: string | null;
  failureCount: number;
  coverage: { daysSoFar: number; daysWithData: number; missingDays: BusinessDay[] } | null;
  /** "183 günün 41'i tamam". */
  backfill: { from: BusinessDay; cursor: BusinessDay | null; doneDays: number; totalDays: number } | null;
  /** Hours without new data before "Gecikti" (the source's own `late_after_hours`, §7.2). */
  lateAfterHours: number;
  /**
   * Last passing "Dene" since the key was saved (server pull); "Geçmişi doldur" needs it with
   * `secret.testedVersionMatches` true. Null for other sources.
   */
  lastTestOkAt: string | null;
  /**
   * "Şu günden yeniden çek" in progress (server pull and device): `from` is the asked day, `doneDays` the days re-read
   * so far (it grows claim by claim for a server pull and chunk by chunk for a device: each accepted chunk that covers
   * the cursor moves it to the day after the chunk, §6.6.8), `totalDays` the days from `from` to yesterday. Null when
   * nothing is waiting.
   */
  resend: { from: BusinessDay; doneDays: number; totalDays: number } | null;
  /**
   * Device sources only. `keyState` and `keyFingerprint` are the active key's, else the newest pending key's.
   * Fork (finance, review 1a D8) `lastCheck`: the last check of the setup that holds that key (`passed` false with the
   * check's code after a failed one: `read_failed`, `account_count`, `scope_too_broad`), null without a key or before
   * any check of it. Always sent (required since review 1a decision 9).
   */
  device: {
    agentId: string | null;
    agentName: string | null;
    deviceName: string | null;
    keyState: BusinessSourceKeyState | null;
    keyFingerprint: string | null;
    lastCheck: { at: string; passed: boolean; code: string | null } | null;
  } | null;
  providerLocks: { currency: string | null; timeZone: string | null; timeZoneDiffersFromFinance: boolean };
  /** Manual and internal sources. */
  monthTotals: { entryCount: number; usdCents: BusinessCents } | null;
  /** `manual_expenses` only. */
  reminders: Array<{ recurringKey: string; vendor: string; category: string; lastEnteredDay: BusinessDay }>;
  openSetupId: string | null;
  openConnectionRequest: { interactionId: string } | null;
  /**
   * Fork (finance) AppsFlyer (doc §8.9): the app the source reads, an AppsFlyer source only (null for every other one):
   * the id the owner typed, and the app's name and currency as the last passing "Dene" read them from AppsFlyer's app
   * list (null before one; the currency falls back to the one the first batch locked). Its days are UTC days. Fork
   * (finance) AdMob (doc §8.10): an AdMob source's app the same way (the name and currency its "Dene" read from the
   * report); its days are Los Angeles days.
   */
  providerApp: { appId: string; appName: string | null; currency: string | null } | null;
  /**
   * Fork (finance) DigitalOcean (doc §8.11): a DigitalOcean source only (null for every other one). `projectNames` are the
   * DigitalOcean projects it books; `replacesRecurringKey` the manual recurring invoice it replaces (null = none).
   * `estimateAvailable` is whether the last "Dene" could read DigitalOcean's daily invoice preview (null before one): without
   * it this month's row comes only with the invoice. `currentMonth` and `previousMonth` are this source's rows of those UTC
   * months (`usdCents` null when there is no row yet); the previous month's row is an estimate until its invoice is read.
   */
  digitalocean: {
    projectNames: string[];
    replacesRecurringKey: string | null;
    estimateAvailable: boolean | null;
    invoicedMonth: BusinessMonth | null;
    currentMonth: { month: BusinessMonth; usdCents: BusinessCents | null };
    previousMonth: { month: BusinessMonth; usdCents: BusinessCents | null };
  } | null;
}
export interface BusinessSourcesResponse {
  month: BusinessMonth;
  asOfDay: BusinessDay;
  financeTimeZone: string;
  sources: BusinessSourceView[];
}
export interface BusinessSecretOption {
  secretId: string;
  name: string;
  key: string;
  latestVersion: number;
  lastRotatedAt: string | null;
  createdAt: string;
  designatedForFinance: boolean;
  usedByAgents: number;
  usedElsewhere: number;
  selectable: boolean;
  reason: BusinessSecretOptionBlockedReason | null;
}
export interface BusinessSecretOptionsResponse {
  options: BusinessSecretOption[];
}
/**
 * `POST /sources/:id/test` ("Dene", §8.8.7): yesterday's three figures, or a mapped code. Fork (finance) AppsFlyer (doc
 * §8.9): an AppsFlyer source answers `kind: "attribution"` with the app the token's account holds and yesterday's (UTC)
 * counts and cost in the app's currency (`costCents` null when AppsFlyer sent no cost). A refused answer of an
 * unexpected shape names only what it saw (`seen`: the CSV header names or the app list's field names, never a value or
 * a URL), so the first real test tells what the parser has to read.
 */
export type BusinessSourceTestResult =
  | { ok: true; kind?: undefined; day: BusinessDay; customersPaidCents: BusinessCents; proceedsCents: BusinessCents; netCents: BusinessCents }
  | BusinessAttributionTestPass
  | BusinessAdmobTestPass
  | BusinessDigitaloceanTestPass
  | { ok: false; code: BusinessSourceErrorCode; message: string; seen?: BusinessProviderShapeSeen };
/**
 * Fork (finance) AdMob (doc §8.10.3): the app's report of the last 90 Los Angeles days read. `earningsCents` is
 * yesterday's estimated earnings (Los Angeles day) in the account's `currency`; `daysWithData` the days the report had.
 */
export interface BusinessAdmobTestPass {
  ok: true;
  kind: "admob";
  day: BusinessDay;
  appId: string;
  appName: string | null;
  currency: string;
  earningsCents: BusinessCents;
  daysWithData: number;
  timeZone: string;
}
/**
 * Fork (finance) DigitalOcean (doc §8.11.3). `projects`: each chosen project name and whether the latest invoice's (or
 * the invoice preview's) items carried it. `namesSeen`: the project names those items carried (names only, never another
 * project's amount; at most 50). `unassignedItems`: items without a project, which no source books. `invoice`: the
 * chosen projects' total of the latest invoiced month; `estimate`: their month to date from the daily invoice preview,
 * null when the preview cannot be read (`previewReadable` false: this month's row then comes with the invoice).
 */
export interface BusinessDigitaloceanTestPass {
  ok: true;
  kind: "digitalocean";
  projects: Array<{ name: string; seen: boolean }>;
  namesSeen: string[];
  unassignedItems: number;
  invoice: { month: BusinessMonth; cents: BusinessCents } | null;
  estimate: { month: BusinessMonth; cents: BusinessCents } | null;
  previewReadable: boolean;
}
export interface BusinessAttributionTestPass {
  ok: true;
  kind: "attribution";
  day: BusinessDay;
  appId: string;
  appName: string | null;
  currency: string;
  installs: number;
  clicks: number;
  impressions: number;
  costCents: BusinessCents | null;
}
/**
 * The names an answer of an unexpected shape carried: the report's CSV header, or the app list entry's fields. Fork
 * (finance) AdMob and DigitalOcean (doc §8.10, §8.11): an AdMob token, account or report answer's field names, a
 * DigitalOcean invoice list's or items' field names, and for `projects` the project names the invoice items carried
 * (a chosen name was not among them: `project_not_found`).
 */
export interface BusinessProviderShapeSeen {
  part: "report" | "app_list" | "token" | "account" | "invoices" | "items" | "projects";
  names: string[];
}
/**
 * Fork (finance) AdMob (doc §8.10.2): `GET /sources/:id/oauth/google`: the redirect URI the owner's Google web client
 * must list (its only one), or why "Google'a bağlan" cannot run here (no https public address: the owner pastes the
 * credentials JSON through `connect` instead).
 */
export interface BusinessGoogleOauthInfo {
  available: boolean;
  redirectUri: string | null;
  code: "oauth_public_url_missing" | null;
  scope: string;
}
/** `POST /sources/:id/oauth/google/start`: the Google sign-in page to open, single use, until `expiresAt`. */
export interface BusinessGoogleOauthStartResult {
  authorizationUrl: string;
  redirectUri: string;
  expiresAt: string;
}
/** The callback sends the owner back to the source's key page with `?google=<result>` (doc §8.10.2). */
export type { BusinessGoogleOauthResult };
/**
 * Fork (finance) AdMob and DigitalOcean (doc §2.4 of the design, §8.10.5, §8.11.5): the details of a 409 `manual_overlap`
 * from activation: the manual rows of the same money on the days the source will own (at most 200, oldest first) and
 * how many there are; the screen voids them and activates again.
 */
export interface BusinessManualOverlapDetails {
  sourceId: string;
  from: BusinessDay;
  total: number;
  entries: Array<{ entryId: string; day: BusinessDay; category: BusinessLedgerCategory; projectId: string | null; vendor: string | null; usdCents: BusinessCents }>;
}
export interface BusinessDeviceCandidate {
  agentId: string;
  agentName: string;
  environmentId: string;
  environmentName: string;
  deviceId: string | null;
  deviceName: string | null;
  availability: BusinessDeviceAvailability;
  availabilityMessage: string | null;
  allowed: boolean;
  blockedReason: BusinessDeviceCandidateBlockedReason | null;
}
export interface BusinessDeviceCandidatesResponse {
  candidates: BusinessDeviceCandidate[];
}
/**
 * `BusinessDeviceSetupView` (§6.2.6): a setup that has not activated reads `expired` past `expiresAt`; an `active`
 * setup never expires.
 */
export interface BusinessDeviceSetupView {
  id: string;
  status: BusinessDeviceSetupState;
  startedAt: string;
  startedByName: string;
  expiresAt: string;
  agent: { id: string; name: string } | null;
  environment: { id: string; name: string } | null;
  device: { id: string; name: string } | null;
  task: { issueId: string; identifier: string; status: string } | null;
  /**
   * Fork (finance, review 1a D8): the setup's latest "Tekrar kontrol et" task, linked like `task` (kept after it
   * closes); null before the first. Always sent (required since review 1a decision 9).
   */
  recheckTask: { issueId: string; identifier: string; status: string } | null;
  run: { state: "queued" | "running" | "waiting" | "failed" | "succeeded" | null; waitReason: string | null };
  providerKey: { publicKeyPem: string; fingerprint: string; reused: boolean } | null;
  deviceKey: { keyId: string; fingerprint: string; state: BusinessSourceKeyState } | null;
  check: {
    at: string;
    passed: boolean;
    code: string | null;
    roles: string[];
    accountCount: number;
    readOk: boolean;
    campaignsSeen: number;
    currency: string | null;
    timeZone: string | null;
    credentialExpiresAt: string | null;
  } | null;
  failureCode: string | null;
  /** `${BUSINESS_DEVICE_KIT_COMMAND} configure --source <sourceKey>`. */
  configureCommand: string;
  schedule: { utcTime: typeof BUSINESS_DEVICE_SCHEDULE_UTC };
  backfillDays: typeof BUSINESS_DEVICE_BACKFILL_DAYS;
  /**
   * Kit drift (§9.3, phase0-facts item 3): the setup report's kit version and SHA-256 against the expected kit in
   * Ayarlar (`deviceKitVersion`, `deviceKitSha256`). A warning only, never a block or a proof. Null until the kit
   * reported or while Ayarlar names no expected kit; an expected value left empty is not compared.
   */
  kitDrift: {
    expectedVersion: string | null;
    expectedSha256: string | null;
    reportedVersion: string;
    reportedSha256: string;
    matches: boolean;
  } | null;
  /**
   * `note: "reused"` marks steps 3–5 done because this device already had the provider key and ids (§9.12: the
   * provider key was reused and the check passed): "Bu cihazda daha önce yapıldı".
   */
  steps: Array<{ key: BusinessDeviceSetupStep; state: BusinessDeviceStepState; at: string | null; detail: string | null; note: BusinessDeviceStepNote | null }>;
}
export interface BusinessSourceSetupResponse {
  source: BusinessSourceView;
  setup: BusinessDeviceSetupView | null;
}
/** §9.3 report response (an identical repeat gets the same answer). */
export interface BusinessDeviceReportResponse {
  setupId: string;
  companyId: string;
  sourceId: string;
  sourceKey: string;
  deviceKeyId: string;
  deviceKeyFingerprint: string;
  providerKeyFingerprint: string;
  publicBaseUrl: string;
  routes: { check: string; ingest: string; rotate: string; status: string };
  expectedAccountCount: number;
  allowedRoles: string[];
  next: "configure";
}
/**
 * §9.5 check response. The kit needs `activated: true`, `keyState: "active"` and `sourceId` on a pass (a re-check of
 * an active key passes the same way). A fail carries the key's state after the check: `"active"` after `read_failed`
 * on an activated key (a warning; pushes go on), else `"pending"`.
 */
export type BusinessDeviceCheckResponse =
  | {
      activated: true;
      keyState: "active";
      sourceId: string;
      schedule: { utcTime: typeof BUSINESS_DEVICE_SCHEDULE_UTC };
      backfillDays: number;
      resendDays: number;
      windowMaxDays: number;
      currencyLocked: string | null;
      timeZoneLocked: string | null;
    }
  | { activated: false; code: BusinessDeviceCheckCode; keyState: Extract<BusinessSourceKeyState, "pending" | "active"> };
/** §9.6 ingest response: counts only (the key reads nothing). */
export interface BusinessDeviceIngestResponse extends Omit<BusinessIngestResult, "cohorts"> {
  resumeFromDay: BusinessDay;
}
export interface BusinessDeviceRotateResponse {
  keyId: string;
  fingerprint: string;
}
/**
 * §9.8 status: `resumeFromDay` is the earlier of `resend_from` and `last_data_day + 1` (whichever exists), else
 * `yesterday − 87`, and never before `yesterday − 87` (days of the report zone; Apple keeps 88 days). `keyState` other
 * than `"active"` stops the kit's push.
 */
export interface BusinessDeviceStatusResponse {
  sourceId: string;
  keyState: BusinessSourceKeyState;
  connectionStatus: BusinessSourceConnectionState;
  schedule: { utcTime: typeof BUSINESS_DEVICE_SCHEDULE_UTC };
  resumeFromDay: BusinessDay;
  resendDays: number;
  backfillDays: number;
  windowMaxDays: number;
  currencyLocked: string | null;
  timeZoneLocked: string | null;
  serverTime: string;
}

// ---------------------------------------------------------------------------
// §6.6 The internal batch writer's normalized shape (device ingest and the Adapty pull)
// ---------------------------------------------------------------------------

export interface NormalizedBusinessBatch {
  /** Device: the kit's UUID for this request; pull: `pull:<sourceId>:<from>:<to>:<attemptIso>`. */
  batchKey: string;
  /** Whole days; the batch is authoritative for this window (§6.6.4). */
  window: { from: BusinessDay; to: BusinessDay };
  /** ISO 4217 of every ledger amount in the batch (Adapty: "USD"). */
  currency: string;
  /** Apple account time zone; null for Adapty (requested in the finance zone). */
  providerTimeZone: string | null;
  ledger: Array<{
    day: BusinessDay;
    category: BusinessLedgerCategory;
    amountCents: BusinessCents;
    subscriptionKind?: BusinessSubscriptionKind;
    acquisition?: BusinessAcquisition;
    country?: string;
    campaignExternalId?: string;
  }>;
  /** `value`: a whole number for counts, cents for usd_cents. */
  measures: Array<{ day: BusinessDay; metric: BusinessMeasureMetric; value: string; campaignExternalId?: string; country?: string; acquisition?: BusinessAcquisition }>;
  campaigns: Array<{ externalId: string; name: string; providerStatus?: string }>;
  cohorts: Array<{
    scope: BusinessCohortScope;
    campaignKey?: string;
    installDay: BusinessDay;
    ageDays: number;
    grossCents: BusinessCents;
    proceedsCents: BusinessCents;
    netCents: BusinessCents;
    paidSubscribers?: number;
    installs?: number;
  }>;
  /** Install days covered by `cohorts` (upsert only, never zeroed). */
  cohortWindow?: { from: BusinessDay; to: BusinessDay };
  /** Phase 3. */
  storeReport?: { month: BusinessMonth; lines: Array<{ category: "customers_paid" | "store_tax" | "refunds" | "store_commission"; amountCents: BusinessCents; country?: string }> };
  /**
   * Fork (finance) AppsFlyer (doc §8.9): attribution day rows (`business_attribution_days`), per day, agency, media source
   * and campaign; only a source whose service provides `attribution` may send them, and the batch is authoritative for
   * them in its window. `costCents` is in the batch's `currency` (the app's), null when the provider sent none (`N/A`).
   */
  attribution?: Array<{
    day: BusinessDay;
    mediaSource: string;
    agency: string | null;
    campaign: string | null;
    channel: BusinessAttributionChannel | null;
    installs: number;
    clicks: number;
    impressions: number;
    costCents: BusinessCents | null;
  }>;
}
export type BusinessIngestWriter = { kind: "device"; keyId: string; keyFingerprint: string } | { kind: "pull"; leaseToken: string };
export interface BusinessIngestResult {
  batchKey: string;
  window: { from: BusinessDay; to: BusinessDay };
  ledger: { inserted: number; updated: number; unchanged: number; zeroed: number; skippedVoided: number; adjusted: number };
  measures: { inserted: number; updated: number; unchanged: number; zeroed: number };
  campaigns: { inserted: number; updated: number };
  cohorts: { inserted: number; updated: number; unchanged: number };
  /** Fork (finance) AppsFlyer (doc §8.9): present for a source that writes attribution rows. */
  attribution?: { inserted: number; updated: number; unchanged: number; zeroed: number };
}
