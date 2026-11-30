/**
 * Fork (finance) AppsFlyer (doc/business-finance.md §8.9): the AppsFlyer protocol of the server pull, an attribution
 * source. It reads one app's Aggregate Pull report `partners_by_date_report/v5` (one CSV per app and day range, grouped
 * by date, agency, media source and campaign; installs counted by install day) and the account's app list, and returns
 * normalized attribution rows; shared code never sees a CSV or an AppsFlyer payload (rules/module-boundaries.mdc). The
 * transport (the GET, the redirect followed by hand, the bounded read, the classification) is in `appsflyer-http.ts`
 * and the CSV reader in `rfc4180.ts`.
 *
 * Facts (letters as in the doc: D read on dev.appsflyer.com, S from support-page excerpts, T third-party code):
 * - `GET https://hq1.appsflyer.com/api/agg-data/export/app/{app-id}/partners_by_date_report/v5?from=&to=` with
 *   `Authorization: Bearer <API V2 token>`; days are UTC without a `timezone` parameter; the answer is a redirect to a
 *   `text/csv` file (D1, D7); at most 200K rows, and at exactly 200K rows are missing (S1).
 * - The column names below come from third-party parsers (T1, T2), not from AppsFlyer: they are unverified. The parser is
 *   strict on them, so the first real "Dene" with a different header answers `response_shape` with the header names it
 *   saw (never a value), and the mapping is fixed from that.
 * - Cost can be `N/A` (T2, T3; no ROI360 for Apple Ads cost, S8, S10); organic installs come in a row whose media source
 *   is `Organic`. Amounts are in the app's currency (D1), which the app list names (D9).
 * - Quotas (S7): ranges of 2 days or less share one call a minute per app and report; 3 days or more 24 calls a day per
 *   app and 120 per account, reset at 00:00 UTC. So a claim makes one app-list call and at most 6 report calls, every
 *   window at least 3 days long (`minWindowDays`), and "Dene" reads one day (the per-minute bucket).
 *
 * Money: none. The rows are attribution counts with an informational cost; Apple Ads spend stays the device source's
 * ledger rows and the batch writer refuses any ledger row from this source.
 */
import {
  BUSINESS_APPSFLYER_REPORT_TIME_ZONE,
  isAppsflyerAppId,
  isBusinessDay,
  sumCents,
  usdToCents,
  type BusinessAdChannel,
  type BusinessCents,
  type BusinessDay,
  type BusinessProviderShapeSeen,
  type NormalizedBusinessBatch,
} from "@paperclipai/shared";
import {
  BUSINESS_PULL_MAX_WINDOW_DAYS, BusinessPullError, businessPullFailure, type BusinessPullFetcher, type BusinessPullProvider,
  type BusinessPullWindowInput,
} from "../pull-schedule.js";
import {
  APPSFLYER_API_ORIGIN, APPSFLYER_MAX_BODY_BYTES, APPSFLYER_MAX_JSON_BYTES, appsflyerFailure, getAppsflyer,
  type AppsflyerCallContext,
} from "./appsflyer-http.js";
import { CsvParseError, parseCsv } from "./rfc4180.js";

export {
  APPSFLYER_API_ORIGIN, APPSFLYER_MAX_BODY_BYTES, APPSFLYER_REDIRECT_HOST_SUFFIXES, appsflyerQuotaResetMs, appsflyerRedirectAllowed,
} from "./appsflyer-http.js";

/** The account's apps (D9): 20 calls a minute and 100 a day (S11); one call per claim and per "Dene". */
export const APPSFLYER_APPS_URL = `${APPSFLYER_API_ORIGIN}/api/mng/apps`;
/** Report calls one claim may make (S7: 24 a day per app; steady state is one a day). */
export const APPSFLYER_CLAIM_REPORT_CALLS = 6;
/** Ranges of 3 days or more use the daily quota; shorter ones the one-call-a-minute bucket (S7). */
export const APPSFLYER_MIN_WINDOW_DAYS = 3;
/** A report of this many rows or more is cut (S1: "assume rows are missing"). */
export const APPSFLYER_MAX_ROWS = 200_000;
/** Pages of the app list read before giving up on an app id. */
const APP_LIST_MAX_PAGES = 5;
/** Names an unexpected answer reports back ("Dene"): at most this many, each this long. */
const SEEN_MAX_NAMES = 80;
const SEEN_MAX_LENGTH = 80;
const MAX_COUNT = 2_147_483_647;

/** The report's columns (T1, T2; unverified): every one is required. */
export const APPSFLYER_REPORT_COLUMNS = {
  day: "Date",
  agency: "Agency/PMD (af_prt)",
  mediaSource: "Media Source (pid)",
  campaign: "Campaign (c)",
  impressions: "Impressions",
  clicks: "Clicks",
  installs: "Installs",
  cost: "Total Cost",
} as const;
type ReportColumn = keyof typeof APPSFLYER_REPORT_COLUMNS;

/** The report URL of one app and day range (UTC days: no `timezone` parameter). */
export function appsflyerReportUrl(appId: string, from: BusinessDay, to: BusinessDay): string {
  if (!isAppsflyerAppId(appId)) throw appsflyerFailure("bad_request");
  return `${APPSFLYER_API_ORIGIN}/api/agg-data/export/app/${appId}/partners_by_date_report/v5?from=${from}&to=${to}`;
}

// ---------------------------------------------------------------------------
// An answer of an unexpected shape: the names it carried, never a value
// ---------------------------------------------------------------------------

/** A `response_shape` failure that names what the answer carried (header or field names), for "Dene" only. */
export class AppsflyerShapeError extends BusinessPullError {
  readonly seen: BusinessProviderShapeSeen;
  constructor(part: BusinessProviderShapeSeen["part"], names: readonly string[]) {
    super(businessPullFailure("response_shape"));
    this.name = "AppsflyerShapeError";
    this.seen = { part, names: cleanNames(names) };
  }
}

/** Names as they may leave: control and format characters dropped, each cut to 80 characters, at most 80 of them. */
function cleanNames(names: readonly string[]): string[] {
  return names.slice(0, SEEN_MAX_NAMES).map((name) =>
    Array.from(String(name).replace(/[\p{Cc}\p{Cf}]/gu, "").trim()).slice(0, SEEN_MAX_LENGTH).join(""));
}

// ---------------------------------------------------------------------------
// The report: CSV → attribution rows
// ---------------------------------------------------------------------------

export type AppsflyerAttributionRow = NonNullable<NormalizedBusinessBatch["attribution"]>[number];

function headerKey(name: string): string {
  return name.replace(/^﻿/, "").trim().replace(/\s+/g, " ").toLowerCase();
}

const NONE_LABELS = new Set(["", "none", "n/a", "null", "-"]);

/** A name cut to the database's limit (characters, not UTF-16 halves). */
function capped(value: string, max: number): string {
  const characters = Array.from(value);
  return characters.length <= max ? value : characters.slice(0, max).join("");
}

function optionalName(raw: string, max: number): string | null {
  const value = raw.trim();
  return NONE_LABELS.has(value.toLowerCase()) ? null : capped(value, max);
}

/**
 * The channel a media source (`pid`) counts in; null for organic installs. The pid values are AppsFlyer's integrated
 * partner ids as third-party code and AppsFlyer's partner list name them (unverified until the first real report):
 * `Apple Search Ads`, `Facebook Ads` (and Instagram), `googleadwords_int`, `tiktokglobal_int` / `bytedanceglobal_int`.
 */
export function appsflyerChannel(mediaSource: string): BusinessAdChannel | null {
  const pid = mediaSource.trim().toLowerCase();
  if (pid === "organic") return null;
  if (/apple\s*search\s*ads|^asa$|^apple_?search/.test(pid)) return "apple_ads";
  if (/facebook|instagram|^meta\b/.test(pid)) return "meta";
  if (/googleadwords|google\s*ads|^google_int$/.test(pid)) return "google_ads";
  if (/tiktok|bytedance/.test(pid)) return "tiktok";
  return "other";
}

/** A count cell: digits (a `.0` tail allowed); empty or `N/A` is 0. Anything else is a shape problem. */
function countOf(raw: string, header: readonly string[]): number {
  const text = raw.trim();
  if (NONE_LABELS.has(text.toLowerCase())) return 0;
  const match = /^(\d{1,10})(?:\.0+)?$/.exec(text);
  const value = match ? Number(match[1]) : Number.NaN;
  if (!Number.isSafeInteger(value) || value > MAX_COUNT) throw new AppsflyerShapeError("report", header);
  return value;
}

/** A cost cell in the app currency's major units → cents; empty or `N/A` is null (no cost). */
function costOf(raw: string, header: readonly string[]): BusinessCents | null {
  const text = raw.trim();
  if (NONE_LABELS.has(text.toLowerCase())) return null;
  if (!/^\d{1,13}(?:\.\d{1,12})?$/.test(text)) throw new AppsflyerShapeError("report", header);
  return usdToCents(text);
}

/** Two costs added; null only while both are null (no row carried a cost). */
function sumCostCents(a: BusinessCents | null, b: BusinessCents | null): BusinessCents | null {
  if (a === null) return b;
  if (b === null) return a;
  return sumCents([a, b]);
}

/**
 * The report's rows within `window`, one per day, agency, media source and campaign (rows of the same key summed). Strict
 * on the header: a missing required column, a row of another width, a day outside the window or a cell that is not a
 * count or an amount refuses the answer with the header names (`AppsflyerShapeError`); 200,000 rows or more are
 * `response_too_large` (S1).
 */
export function parseAppsflyerReport(text: string, window: { from: BusinessDay; to: BusinessDay }): AppsflyerAttributionRow[] {
  let records: string[][];
  try {
    records = parseCsv(text, { maxRecords: APPSFLYER_MAX_ROWS + 1 });
  } catch (error) {
    if (error instanceof CsvParseError && error.reason === "too_many_records") throw appsflyerFailure("response_too_large");
    throw new AppsflyerShapeError("report", []);
  }
  const header = records[0] ?? [];
  const index = new Map<string, number>();
  header.forEach((name, position) => {
    const key = headerKey(name);
    if (!index.has(key)) index.set(key, position);
  });
  const columns = {} as Record<ReportColumn, number>;
  for (const [column, name] of Object.entries(APPSFLYER_REPORT_COLUMNS) as Array<[ReportColumn, string]>) {
    const position = index.get(headerKey(name));
    if (position === undefined) throw new AppsflyerShapeError("report", header);
    columns[column] = position;
  }
  const body = records.slice(1).filter((record) => record.some((cell) => cell.trim() !== ""));
  if (body.length >= APPSFLYER_MAX_ROWS) throw appsflyerFailure("response_too_large");
  const rows = new Map<string, AppsflyerAttributionRow>();
  for (const record of body) {
    if (record.length !== header.length) throw new AppsflyerShapeError("report", header);
    const day = record[columns.day]!.trim();
    if (!isBusinessDay(day) || day < window.from || day > window.to) throw new AppsflyerShapeError("report", header);
    const mediaSource = capped(record[columns.mediaSource]!.trim(), 200) || "unknown";
    const agency = optionalName(record[columns.agency]!, 200);
    const campaign = optionalName(record[columns.campaign]!, 300);
    const row: AppsflyerAttributionRow = {
      day,
      mediaSource,
      agency,
      campaign,
      channel: appsflyerChannel(mediaSource),
      installs: countOf(record[columns.installs]!, header),
      clicks: countOf(record[columns.clicks]!, header),
      impressions: countOf(record[columns.impressions]!, header),
      costCents: costOf(record[columns.cost]!, header),
    };
    const key = [day, agency ?? "", mediaSource, campaign ?? ""].join("\u0000");
    const held = rows.get(key);
    if (!held) {
      rows.set(key, row);
      continue;
    }
    held.installs = Math.min(MAX_COUNT, held.installs + row.installs);
    held.clicks = Math.min(MAX_COUNT, held.clicks + row.clicks);
    held.impressions = Math.min(MAX_COUNT, held.impressions + row.impressions);
    held.costCents = sumCostCents(held.costCents, row.costCents);
  }
  return [...rows.values()].sort((a, b) =>
    a.day.localeCompare(b.day) || a.mediaSource.localeCompare(b.mediaSource) || (a.campaign ?? "").localeCompare(b.campaign ?? "")
    || (a.agency ?? "").localeCompare(b.agency ?? ""));
}

// ---------------------------------------------------------------------------
// The app list (D9)
// ---------------------------------------------------------------------------

export interface AppsflyerApp {
  id: string;
  name: string | null;
  currency: string;
  timeZone: string | null;
}

type JsonObject = Record<string, unknown>;
const isObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/** Field names of an app list answer (top level, then its first entry and that entry's `attributes`), never values. */
function appListNames(body: unknown): string[] {
  const names: string[] = [];
  const entries = Array.isArray(body) ? body : isObject(body) ? (Array.isArray(body.data) ? body.data : null) : null;
  if (isObject(body)) names.push(...Object.keys(body));
  const first = entries?.[0];
  if (isObject(first)) {
    names.push(...Object.keys(first).map((key) => `data.${key}`));
    if (isObject(first.attributes)) names.push(...Object.keys(first.attributes).map((key) => `data.attributes.${key}`));
  }
  return names;
}

/**
 * One page of the app list. The shape is read leniently, since only its field names are documented (D9): entries in
 * `data` (or the root array), each with its fields at the top or in `attributes` (JSON:API); `links.next` names the next
 * page. An answer with no list, or an entry without an id, is a shape problem naming the fields it carried.
 */
export function parseAppsflyerAppList(body: unknown): { apps: Array<Omit<AppsflyerApp, "currency"> & { currency: string | null }>; next: string | null } {
  const entries = Array.isArray(body) ? body : isObject(body) && Array.isArray(body.data) ? body.data : null;
  if (!entries) throw new AppsflyerShapeError("app_list", appListNames(body));
  const apps = entries.map((entry) => {
    if (!isObject(entry)) throw new AppsflyerShapeError("app_list", appListNames(body));
    const attributes = isObject(entry.attributes) ? entry.attributes : {};
    const field = (...keys: string[]) => {
      for (const key of keys) {
        const value = text(attributes[key]) ?? text(entry[key]);
        if (value !== null) return value;
      }
      return null;
    };
    const id = text(entry.id) ?? field("app_id");
    if (id === null) throw new AppsflyerShapeError("app_list", appListNames(body));
    const currency = field("currency");
    return {
      id,
      name: field("name", "app_name"),
      currency: currency && /^[A-Za-z]{3}$/.test(currency) ? currency.toUpperCase() : null,
      timeZone: field("time_zone", "timezone"),
    };
  });
  const links = isObject(body) && isObject(body.links) ? body.links : null;
  return { apps, next: text(links?.next) };
}

async function getJson(ctx: AppsflyerCallContext, url: string): Promise<unknown> {
  const { bytes } = await getAppsflyer(ctx, url, { accept: "application/json", maxBytes: APPSFLYER_MAX_JSON_BYTES });
  try {
    return JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    throw new AppsflyerShapeError("app_list", []);
  }
}

/**
 * The app of `appId` in the token's account, from the app list (at most 5 pages; a next page is read only on AppsFlyer's
 * API host). Not listed: `app_not_found` (a wrong id, a missing `id` prefix or a token of another account). An entry
 * without a currency is a shape problem: the cost could not be labelled.
 */
export async function findAppsflyerApp(ctx: AppsflyerCallContext, appId: string): Promise<AppsflyerApp> {
  let url: string | null = APPSFLYER_APPS_URL;
  for (let page = 0; url !== null && page < APP_LIST_MAX_PAGES; page++) {
    const body = await getJson(ctx, url);
    const { apps, next } = parseAppsflyerAppList(body);
    const app = apps.find((entry) => entry.id === appId);
    if (app) {
      if (app.currency === null) throw new AppsflyerShapeError("app_list", appListNames(body));
      return { ...app, currency: app.currency };
    }
    let following: URL | null = null;
    try {
      following = next ? new URL(next, APPSFLYER_APPS_URL) : null;
    } catch {
      following = null;
    }
    url = following && following.origin === APPSFLYER_API_ORIGIN ? following.toString() : null;
  }
  throw appsflyerFailure("app_not_found");
}

// ---------------------------------------------------------------------------
// The pull window and "Dene"
// ---------------------------------------------------------------------------

/** Claim-scoped state: the app as the claim's first window read it from the app list (one call a claim). */
export interface AppsflyerClaimState {
  app: AppsflyerApp | null;
}

function context(input: { apiKey: string; signal?: AbortSignal; fetcher?: BusinessPullFetcher; now?: () => Date; sourceId?: string }): AppsflyerCallContext {
  return {
    apiToken: input.apiKey,
    signal: input.signal ?? new AbortController().signal,
    fetcher: input.fetcher ?? fetch,
    now: input.now ?? (() => new Date()),
    sourceId: input.sourceId,
  };
}

/** One report read: the CSV body (an HTML page or a body that is not CSV is a shape problem). */
async function readReport(ctx: AppsflyerCallContext, appId: string, window: { from: BusinessDay; to: BusinessDay }) {
  const { bytes, contentType } = await getAppsflyer(ctx, appsflyerReportUrl(appId, window.from, window.to), {
    accept: "text/csv",
    maxBytes: APPSFLYER_MAX_BODY_BYTES,
  });
  const body = Buffer.from(bytes).toString("utf8");
  if (/html/i.test(contentType) || /^\s*</.test(body)) throw new AppsflyerShapeError("report", []);
  return parseAppsflyerReport(body, window);
}

export interface AppsflyerWindowInput extends Omit<BusinessPullWindowInput, "claimState"> {
  claimState?: object;
  now?: () => Date;
  sourceId?: string;
}

/**
 * One pull window: the app from the app list once per claim (its currency labels the cost), then the window's report.
 * The batch carries attribution rows only, in the app's currency, with the provider time zone `UTC` (§6.6.7 locks it).
 */
export async function pullAppsflyerWindow(input: AppsflyerWindowInput): Promise<NormalizedBusinessBatch> {
  const appId = input.appId ?? null;
  const window = input.window;
  if (appId === null || !isAppsflyerAppId(appId) || !isBusinessDay(window.from) || !isBusinessDay(window.to) || window.from > window.to) {
    throw appsflyerFailure("bad_request");
  }
  const ctx = context(input);
  const state = (input.claimState as AppsflyerClaimState | undefined) ?? { app: null };
  state.app ??= await findAppsflyerApp(ctx, appId);
  const attribution = await readReport(ctx, appId, window);
  return {
    batchKey: input.batchKey,
    window: { from: window.from, to: window.to },
    currency: state.app.currency,
    providerTimeZone: BUSINESS_APPSFLYER_REPORT_TIME_ZONE,
    ledger: [],
    measures: [],
    campaigns: [],
    cohorts: [],
    attribution,
  };
}

export interface AppsflyerTestRead {
  app: AppsflyerApp;
  day: BusinessDay;
  installs: number;
  clicks: number;
  impressions: number;
  /** Null when no row of the day carried a cost. */
  costCents: BusinessCents | null;
}

/**
 * "Dene" (doc §8.9): the app from the app list (`app_not_found` when the token's account has no such app), then the
 * report of one UTC day (`day`, yesterday): a one-day range uses the per-minute bucket, so the daily quota of the pull
 * stays untouched. Answers the day's totals and the app's name and currency.
 */
export async function readAppsflyerTest(input: {
  apiKey: string;
  appId: string;
  day: BusinessDay;
  signal?: AbortSignal;
  fetcher?: BusinessPullFetcher;
  now?: () => Date;
  sourceId?: string;
}): Promise<AppsflyerTestRead> {
  if (!isAppsflyerAppId(input.appId) || !isBusinessDay(input.day)) throw appsflyerFailure("bad_request");
  const ctx = context(input);
  const app = await findAppsflyerApp(ctx, input.appId);
  const rows = await readReport(ctx, input.appId, { from: input.day, to: input.day });
  let cost: BusinessCents | null = null;
  const totals = { installs: 0, clicks: 0, impressions: 0 };
  for (const row of rows) {
    totals.installs += row.installs;
    totals.clicks += row.clicks;
    totals.impressions += row.impressions;
    cost = sumCostCents(cost, row.costCents);
  }
  return { app, day: input.day, ...totals, costCents: cost };
}

/** The pull-service registry entry (doc §8.9): UTC days, 6 report calls a claim, windows of at least 3 days. */
export const appsflyerPullProvider: BusinessPullProvider = {
  maxWindowDays: () => BUSINESS_PULL_MAX_WINDOW_DAYS,
  requestsForWindow: () => 1,
  createClaimState: (): AppsflyerClaimState => ({ app: null }),
  pullWindow: (input) => pullAppsflyerWindow(input),
  reportTimeZone: BUSINESS_APPSFLYER_REPORT_TIME_ZONE,
  claimRequestBudget: APPSFLYER_CLAIM_REPORT_CALLS,
  minWindowDays: APPSFLYER_MIN_WINDOW_DAYS,
};
