/**
 * Fork (finance) AdMob (doc/business-finance.md §8.10): in-app ad income of one AdMob app, one ledger row
 * (`in_app_ads`, income) per Los Angeles day. The protocol: the access token from the stored refresh token
 * (`google-oauth.ts`), the AdMob Network report `accounts/{pub-id}/networkReport:generate` with `DATE` × `APP`, the app
 * filter, `ESTIMATED_EARNINGS` and `timeZone: America/Los_Angeles`, in the account's currency (no currency asked, so the
 * report never warns `REPORT_CURRENCY_NOT_ACCOUNT_CURRENCY`). `microsValue` is a decimal string, one million to a unit,
 * so `micros ÷ 10,000` is exactly the cents (`unitsToCents(micros × 1000)`).
 *
 * Facts (design note §1.1, A1–A13): the report streams a JSON array of `header`, `row`s and a `footer`; `DATE` is
 * `YYYYMMDD`; America/Los_Angeles is the only report zone the API accepts, and AdMob finalizes earnings and payments in
 * it; 900 reporting reads a minute per Cloud project, then 429; documented 400, 401, 403 (API off, or a user without
 * access) and 429. Errors: 401 and 403 are a permanent `auth_rejected` ("Google'a yeniden bağlan"), 404 `app_not_found`,
 * 429 `rate_limited` (its `Retry-After` honored), 400 `bad_request`, 5xx, network and timeouts `provider_unavailable`,
 * anything else `response_shape`. An answer of an unknown shape names only the field names it saw (`ProviderShapeError`).
 *
 * Hygiene (H3): the credentials JSON and the access token stay in local variables and the claim state; nothing here logs.
 */
import {
  BUSINESS_ADMOB_REPORT_TIME_ZONE,
  addDays,
  admobPublisherId,
  isAdmobAppId,
  isBusinessDay,
  unitsToCents,
  type BusinessCents,
  type BusinessDay,
  type NormalizedBusinessBatch,
} from "@paperclipai/shared";
import {
  BUSINESS_PULL_MAX_WINDOW_DAYS,
  type BusinessPullFetcher,
  type BusinessPullProvider,
  type BusinessPullWindowInput,
} from "../pull-schedule.js";
import { parseAdmobCredentials, refreshGoogleAccessToken, type GoogleAccessToken } from "./google-oauth.js";
import {
  ProviderShapeError,
  discardBody,
  isRecord,
  jsonFieldNames,
  providerFailure,
  providerRequest,
  providerRetryAfterMs,
  readJsonBody,
  type ProviderCallContext,
} from "./provider-http.js";

export const ADMOB_API_ORIGIN = "https://admob.googleapis.com";
/** Report calls a claim may make on windows: 14 windows of 31 days cover the 400-day history; a token refresh adds one. */
export const ADMOB_CLAIM_REPORT_CALLS = 14;
/** "Dene" reads this many Los Angeles days: the app must appear in them (else `app_not_found`). */
export const ADMOB_TEST_DAYS = 90;
const REQUEST_TIMEOUT_MS = 60_000;
const REPORT_MAX_BYTES = 5_000_000;
const ACCOUNT_MAX_BYTES = 64_000;
const MICROS_PATTERN = /^\d{1,20}$/;

interface AdmobClaimState {
  token: GoogleAccessToken | null;
}

function context(input: { signal?: AbortSignal; fetcher?: BusinessPullFetcher; now?: () => Date }): ProviderCallContext {
  return { signal: input.signal ?? new AbortController().signal, fetcher: input.fetcher ?? fetch, now: input.now ?? (() => new Date()) };
}

/** The access token of the claim (refreshed once, or again when it is about to expire). */
async function accessToken(ctx: ProviderCallContext, apiKey: string, state: AdmobClaimState): Promise<string> {
  if (state.token && state.token.expiresAtMs > ctx.now().getTime()) return state.token.accessToken;
  const credentials = parseAdmobCredentials(apiKey);
  // A vault value that is not Finance's credentials JSON: the owner connects again.
  if (!credentials) throw providerFailure("auth_rejected");
  state.token = await refreshGoogleAccessToken(ctx, credentials);
  return state.token.accessToken;
}

/** A refused AdMob answer → its classified failure. */
async function refusal(ctx: ProviderCallContext, response: Response): Promise<never> {
  const status = response.status;
  const retryAfterMs = status === 429 ? providerRetryAfterMs(response, ctx.now()) : undefined;
  await discardBody(response);
  if (status >= 500) throw providerFailure("provider_unavailable");
  if (status === 429) throw providerFailure("rate_limited", retryAfterMs === undefined ? {} : { retryAfterMs });
  if (status === 401 || status === 403) throw providerFailure("auth_rejected");
  if (status === 404) throw providerFailure("app_not_found");
  if (status === 400) throw providerFailure("bad_request");
  throw providerFailure("response_shape");
}

function dateOf(day: BusinessDay): { year: number; month: number; day: number } {
  return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)), day: Number(day.slice(8, 10)) };
}

/** The report request of one app and window (Los Angeles days, the account currency, rows ordered by day). */
export function admobReportBody(appId: string, window: { from: BusinessDay; to: BusinessDay }): Record<string, unknown> {
  return {
    reportSpec: {
      dateRange: { startDate: dateOf(window.from), endDate: dateOf(window.to) },
      dimensions: ["DATE", "APP"],
      metrics: ["ESTIMATED_EARNINGS"],
      dimensionFilters: [{ dimension: "APP", matchesAny: { values: [appId] } }],
      sortConditions: [{ dimension: "DATE", order: "ASCENDING" }],
      timeZone: BUSINESS_ADMOB_REPORT_TIME_ZONE,
    },
  };
}

export function admobReportUrl(publisherId: string): string {
  return `${ADMOB_API_ORIGIN}/v1/accounts/${encodeURIComponent(publisherId)}/networkReport:generate`;
}

export interface AdmobReport {
  currency: string;
  appName: string | null;
  /** Micros per Los Angeles day (days without a row have no entry). */
  days: Map<BusinessDay, bigint>;
}

/** `YYYYMMDD` → `YYYY-MM-DD`, or null. */
function reportDay(value: unknown): BusinessDay | null {
  if (typeof value !== "string" || !/^\d{8}$/.test(value)) return null;
  const day = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  return isBusinessDay(day) ? day : null;
}

/**
 * The report answer (a JSON array of `{ header }`, `{ row }` and `{ footer }` messages) → the account currency, the
 * app's name and its micros per day. Strict: a header with a three-letter currency, every row of the asked app, a day
 * inside the window and a whole non-negative `microsValue`; any other shape is a `ProviderShapeError` naming the fields
 * it saw (never a value).
 */
export function parseAdmobReport(body: unknown, input: { appId: string; window: { from: BusinessDay; to: BusinessDay } }): AdmobReport {
  if (!Array.isArray(body)) throw new ProviderShapeError("report", jsonFieldNames(body));
  let currency: string | null = null;
  let appName: string | null = null;
  const days = new Map<BusinessDay, bigint>();
  for (const message of body) {
    if (!isRecord(message)) throw new ProviderShapeError("report", []);
    if (isRecord(message.header)) {
      const settings = message.header.localizationSettings;
      const code = isRecord(settings) ? settings.currencyCode : undefined;
      if (typeof code !== "string" || !/^[A-Z]{3}$/.test(code)) throw new ProviderShapeError("report", jsonFieldNames(message.header));
      const zone = message.header.reportingTimeZone;
      if (zone !== undefined && zone !== BUSINESS_ADMOB_REPORT_TIME_ZONE) throw new ProviderShapeError("report", jsonFieldNames(message.header));
      currency = code;
      continue;
    }
    if (isRecord(message.footer)) continue;
    const row = message.row;
    if (!isRecord(row) || !isRecord(row.dimensionValues) || !isRecord(row.metricValues)) {
      throw new ProviderShapeError("report", jsonFieldNames(isRecord(row) ? row : message));
    }
    const date = row.dimensionValues.DATE;
    const app = row.dimensionValues.APP;
    const earnings = row.metricValues.ESTIMATED_EARNINGS;
    const day = isRecord(date) ? reportDay(date.value) : null;
    const micros = isRecord(earnings) && typeof earnings.microsValue === "string" && MICROS_PATTERN.test(earnings.microsValue)
      ? BigInt(earnings.microsValue)
      : null;
    if (day === null || !isRecord(app) || app.value !== input.appId || micros === null || day < input.window.from || day > input.window.to) {
      throw new ProviderShapeError("report", [...jsonFieldNames(row.dimensionValues), ...jsonFieldNames(row.metricValues)]);
    }
    if (appName === null && typeof app.displayLabel === "string" && app.displayLabel.trim()) appName = app.displayLabel.trim();
    days.set(day, (days.get(day) ?? 0n) + micros);
  }
  if (currency === null) throw new ProviderShapeError("report", jsonFieldNames(body));
  return { currency, appName, days };
}

/** Exact cents of a micros amount: `micros ÷ 10,000` cents, as the canonical 7-decimal string. */
export function admobMicrosToCents(micros: bigint): BusinessCents {
  return unitsToCents(micros * 1000n);
}

async function readReport(
  ctx: ProviderCallContext,
  token: string,
  appId: string,
  window: { from: BusinessDay; to: BusinessDay },
): Promise<AdmobReport> {
  const publisherId = admobPublisherId(appId);
  if (!publisherId) throw providerFailure("bad_request");
  const response = await providerRequest(
    ctx,
    admobReportUrl(publisherId),
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(admobReportBody(appId, window)),
    },
    REQUEST_TIMEOUT_MS,
  );
  if (response.status !== 200) return refusal(ctx, response);
  return parseAdmobReport(await readJsonBody(response, REPORT_MAX_BYTES, ctx.signal), { appId, window });
}

export interface AdmobWindowInput extends Omit<BusinessPullWindowInput, "claimState"> {
  claimState?: object;
  now?: () => Date;
}

/**
 * One pull window (Los Angeles days): the claim's access token (refreshed once), then the app's report. The batch
 * carries one `in_app_ads` row per day with earnings, in the account's currency, with the provider time zone
 * `America/Los_Angeles` (§6.6.7 locks both); a day without a row is not carried, so a re-read sets it to zero.
 */
export async function pullAdmobWindow(input: AdmobWindowInput): Promise<NormalizedBusinessBatch> {
  const appId = input.appId ?? null;
  const window = input.window;
  if (appId === null || !isAdmobAppId(appId) || !isBusinessDay(window.from) || !isBusinessDay(window.to) || window.from > window.to) {
    throw providerFailure("bad_request");
  }
  const ctx = context(input);
  const state = (input.claimState as AdmobClaimState | undefined) ?? { token: null };
  const token = await accessToken(ctx, input.apiKey, state);
  const report = await readReport(ctx, token, appId, window);
  return {
    batchKey: input.batchKey,
    window: { from: window.from, to: window.to },
    currency: report.currency,
    providerTimeZone: BUSINESS_ADMOB_REPORT_TIME_ZONE,
    ledger: [...report.days.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([day, micros]) => ({ day, category: "in_app_ads" as const, amountCents: admobMicrosToCents(micros) })),
    measures: [],
    campaigns: [],
    cohorts: [],
  };
}

export interface AdmobTestRead {
  day: BusinessDay;
  appName: string | null;
  currency: string;
  earningsCents: BusinessCents;
  daysWithData: number;
}

/**
 * "Dene" (doc §8.10.3): an access token from the stored refresh token, the AdMob account of the app's publisher id
 * (`accounts.get`: a 404 is `app_not_found`), then one report of the 90 Los Angeles days up to `day` (yesterday): the
 * app must have rows in it (else `app_not_found`). Answers the app's name, the account currency and `day`'s earnings.
 */
export async function readAdmobTest(input: {
  apiKey: string;
  appId: string;
  day: BusinessDay;
  signal?: AbortSignal;
  fetcher?: BusinessPullFetcher;
  now?: () => Date;
}): Promise<AdmobTestRead> {
  const publisherId = admobPublisherId(input.appId);
  if (!publisherId || !isBusinessDay(input.day)) throw providerFailure("bad_request");
  const ctx = context(input);
  const token = await accessToken(ctx, input.apiKey, { token: null });
  const account = await providerRequest(
    ctx,
    `${ADMOB_API_ORIGIN}/v1/accounts/${encodeURIComponent(publisherId)}`,
    { method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } },
    REQUEST_TIMEOUT_MS,
  );
  if (account.status !== 200) await refusal(ctx, account);
  const accountBody = await readJsonBody(account, ACCOUNT_MAX_BYTES, ctx.signal);
  if (!isRecord(accountBody) || (accountBody.publisherId !== undefined && accountBody.publisherId !== publisherId)) {
    throw new ProviderShapeError("account", jsonFieldNames(accountBody));
  }
  const window = { from: addDays(input.day, 1 - ADMOB_TEST_DAYS), to: input.day };
  const report = await readReport(ctx, token, input.appId, window);
  if (report.days.size === 0) throw providerFailure("app_not_found");
  return {
    day: input.day,
    appName: report.appName,
    currency: report.currency,
    earningsCents: admobMicrosToCents(report.days.get(input.day) ?? 0n),
    daysWithData: report.days.size,
  };
}

/** The pull-service registry entry (doc §8.10.4): Los Angeles days, 31-day windows, 14 report calls a claim. */
export const admobPullProvider: BusinessPullProvider = {
  maxWindowDays: () => BUSINESS_PULL_MAX_WINDOW_DAYS,
  requestsForWindow: () => 1,
  createClaimState: (): AdmobClaimState => ({ token: null }),
  pullWindow: (input) => pullAdmobWindow(input),
  reportTimeZone: BUSINESS_ADMOB_REPORT_TIME_ZONE,
  claimRequestBudget: ADMOB_CLAIM_REPORT_CALLS,
  readsFromHistoryStart: true,
};
