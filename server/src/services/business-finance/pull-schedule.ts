/**
 * Fork (finance): pure schedule rules of the daily server pull (doc/business-finance.md §8.4–§8.5).
 *
 * No database, network or clock reads: every function takes the instant or the days it needs, so the
 * claim, the success write and the tests share one definition. The time-zone math uses `Intl` only
 * (no import of `routines.ts`, which drags in half the server). Fork (finance) phase 2: the returns reads of a
 * claim (`businessReturnsPlan`: cohorts per campaign, the funnel per install day) and their provider contract
 * (`BusinessPullReturnsReader`); `pull-returns.ts` loads their inputs and writes them.
 */
import {
  BUSINESS_INGEST_LIMITS,
  BUSINESS_RESEND_DAYS,
  BUSINESS_RETURN_AGES,
  BUSINESS_RETURN_LOOKBACK_DAYS,
  addDays,
  businessAddMonths,
  businessInsightReadKey,
  businessMonthFirstDay,
  businessMonthLastDay,
  businessMonthOfDay,
  dayDiff,
  type BusinessDay,
  type BusinessInsightRead,
  type BusinessInsightRows,
  type BusinessMonth,
  type BusinessScreenFilter,
  type BusinessSourceErrorCode,
  type NormalizedBusinessBatch,
} from "@paperclipai/shared";
import type { BusinessIngestReplaces } from "./ingest-plan.js";

// ---------------------------------------------------------------------------
// §8.4 nextDailyPullAt: the next local HH:MM in the finance time zone
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const LOCAL_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

const wallClockFormatters = new Map<string, Intl.DateTimeFormat>();
function wallClockFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = wallClockFormatters.get(timeZone);
  if (!formatter) {
    // Throws RangeError for an unknown zone; settings writes validate the zone first (422 invalid_time_zone).
    // `hourCycle: "h23"` and not `hour12: false`: some ICU versions print midnight as "24" with the latter.
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    wallClockFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** The wall clock of `instantMs` in `timeZone`, read as if it were UTC (milliseconds, whole seconds). */
function wallClockMs(instantMs: number, timeZone: string): number {
  const parts: Record<string, number> = {};
  for (const part of wallClockFormatter(timeZone).formatToParts(new Date(instantMs))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
}

/** UTC offset of the zone at an instant, in milliseconds (local wall clock − UTC). */
function zoneOffsetMs(instantMs: number, timeZone: string): number {
  return wallClockMs(Math.floor(instantMs / 1000) * 1000, timeZone) - Math.floor(instantMs / 1000) * 1000;
}

function parseLocalTime(localTime: string): { hour: number; minute: number } {
  const match = LOCAL_TIME_PATTERN.exec(localTime);
  if (!match) throw new Error("Invalid pull time (use HH:MM)");
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function dayParts(day: BusinessDay): { year: number; month: number; day: number } {
  return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)), day: Number(day.slice(8, 10)) };
}

function localDayOf(instantMs: number, timeZone: string): BusinessDay {
  return new Date(wallClockMs(instantMs, timeZone)).toISOString().slice(0, 10);
}

/**
 * The first instant strictly after `after` whose wall clock in `timeZone` reads `localTime` ("HH:MM").
 *
 * It is computed from `after` (now), never from a missed slot: a server that was down at 07:00 pulls the
 * overdue source once at startup and next at tomorrow's 07:00. A wall time that does not exist on a
 * spring-forward day is skipped to the next day; on a fall-back day the earlier of the two readings wins.
 * `pull_local_time` is limited to 04:00–10:59, which no current zone's DST change touches.
 * Europe/Istanbul is UTC+3 all year, so 07:00 there is 04:00 UTC.
 */
export function nextDailyPullAt(timeZone: string, localTime: string, after: Date): Date {
  const { hour, minute } = parseLocalTime(localTime);
  const afterMs = after.getTime();
  if (!Number.isFinite(afterMs)) throw new Error("Invalid instant");
  const firstDay = addDays(localDayOf(afterMs, timeZone), -1);
  let best: number | null = null;
  // An instant reading wall time W is W − offset(instant). With at most one offset change near W, the
  // offset is the one in force a day before or a day after W; both candidates are checked exactly.
  for (let index = 0; index < 4; index++) {
    const parts = dayParts(addDays(firstDay, index));
    const wallMs = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute, 0);
    const offsets = new Set([zoneOffsetMs(wallMs - DAY_MS, timeZone), zoneOffsetMs(wallMs + DAY_MS, timeZone)]);
    for (const offset of offsets) {
      const candidate = wallMs - offset;
      if (candidate <= afterMs) continue;
      if (wallClockMs(candidate, timeZone) !== wallMs) continue; // inside a DST gap: that wall time does not exist
      if (best === null || candidate < best) best = candidate;
    }
  }
  if (best === null) throw new Error("No matching local time within three days");
  return new Date(best);
}

// ---------------------------------------------------------------------------
// §8.5 Failure classes and backoff
// ---------------------------------------------------------------------------

/**
 * A classified pull failure. `permanent` stops pulling (`next_pull_at = null`, status `error`) until the owner
 * reconnects or a test passes; `capImmediately` goes straight to the 6-hour cap (a provider change or our
 * own bug: do not hammer); `retryAfterMs` is the provider's `Retry-After`. `message` is a mapped text, never
 * a provider body.
 */
export type PullFailure = {
  permanent: boolean;
  capImmediately?: boolean;
  retryAfterMs?: number;
  code: BusinessSourceErrorCode;
  message: string;
};

export const BUSINESS_PULL_BACKOFF_BASE_MS = 5 * MINUTE_MS;
export const BUSINESS_PULL_BACKOFF_CAP_MS = 6 * 3_600_000;
export const BUSINESS_PULL_RETRY_AFTER_MAX_MS = 24 * 3_600_000;

/**
 * The §8.5 table: which codes stop pulling (permanent) and which go straight to the 6-hour cap.
 * Every other code is transient (5 minutes doubling to 6 hours). The device-only check codes never come
 * from a pull; they are listed as permanent so an unexpected use cannot loop.
 */
const PERMANENT_CODES: ReadonlySet<BusinessSourceErrorCode> = new Set<BusinessSourceErrorCode>([
  "auth_rejected", "secret_missing", "secret_inactive", "binding_missing", "secret_shared",
  "currency_changed", "timezone_changed", "credential_expired",
  "scope_too_broad", "account_count", "read_failed", "key_revoked",
  // Fork (finance) AppsFlyer (doc §8.9): the app id is not in the token's account; the owner fixes the key or the app.
  "app_not_found",
  // Fork (finance) DigitalOcean (doc §8.11): a chosen project name is not in the invoice items ("Dene" only).
  "project_not_found",
]);
const CAP_IMMEDIATELY_CODES: ReadonlySet<BusinessSourceErrorCode> = new Set<BusinessSourceErrorCode>([
  "bad_request", "response_shape", "response_too_large",
]);

/**
 * The mapped message stored in `business_data_sources.last_error` (Turkish, the owner's language). It names
 * the cause and the next step only: never a key, header, URL or provider body. The UI shows its own
 * `finance.json` text for the code; this is the stored fallback.
 */
export const BUSINESS_SOURCE_ERROR_MESSAGES: Record<BusinessSourceErrorCode, string> = {
  auth_rejected: "Sağlayıcı anahtarı reddetti. Yeni bir anahtar girin.",
  secret_missing: "Kayıtlı anahtar bulunamadı. Anahtarı yeniden girin.",
  secret_inactive: "Kayıtlı anahtar etkin değil. Anahtarı yeniden girin.",
  binding_missing: "Anahtar bu kaynağa bağlı değil. Anahtarı yeniden girin.",
  secret_shared: "Bu anahtar başka bir yerde de kullanılıyor. Finans için ayrı bir anahtar girin.",
  key_read_failed: "Anahtar okunamadı. Paperclip biraz sonra yeniden deneyecek.",
  fx_rate_missing: "Bu para birimi için kur yok. Ayarlar'dan kur girin.",
  rate_limited: "Sağlayıcının istek sınırına ulaşıldı. Paperclip biraz sonra yeniden deneyecek.",
  provider_unavailable: "Sağlayıcıya ulaşılamadı. Paperclip biraz sonra yeniden deneyecek.",
  bad_request: "Sağlayıcı isteği kabul etmedi. Paperclip 6 saat sonra yeniden deneyecek.",
  response_shape: "Sağlayıcının yanıtı beklenen biçimde değil. Alan eşlemesini kontrol edin.",
  response_too_large: "Sağlayıcının yanıtı çok büyük. Paperclip 6 saat sonra yeniden deneyecek.",
  currency_changed: "Kaynağın para birimi değişti. Kilitleri sıfırlayıp yeniden bağlayın.",
  timezone_changed: "Kaynağın saat dilimi değişti. Kilitleri sıfırlayıp yeniden bağlayın.",
  credential_expired: "Anahtarın süresi doldu. Yeni bir anahtar girin.",
  scope_too_broad: "Anahtarın yetkisi salt okumadan geniş.",
  account_count: "Anahtar beklenenden farklı sayıda hesap görüyor.",
  read_failed: "Cihaz sağlayıcıdan okuyamadı.",
  key_revoked: "Cihaz anahtarı iptal edildi.",
  app_not_found: "Sağlayıcı bu uygulamayı anahtarın hesabında bulamadı. Uygulama kimliğini ve anahtarı kontrol edin.",
  project_not_found: "Seçilen DigitalOcean projesi faturalarda görünmedi. Proje adlarını kontrol edin.",
};

/** A classified failure for a code (§8.5), with the provider's `Retry-After` when there was one. */
export function businessPullFailure(code: BusinessSourceErrorCode, extra: { retryAfterMs?: number } = {}): PullFailure {
  const failure: PullFailure = {
    permanent: PERMANENT_CODES.has(code),
    code,
    message: BUSINESS_SOURCE_ERROR_MESSAGES[code],
  };
  if (CAP_IMMEDIATELY_CODES.has(code)) failure.capImmediately = true;
  if (typeof extra.retryAfterMs === "number" && Number.isFinite(extra.retryAfterMs) && extra.retryAfterMs >= 0) {
    failure.retryAfterMs = extra.retryAfterMs;
  }
  return failure;
}

/**
 * Whether a failure moves the source to `error` ("Hata", §7.2). Permanent failures do (§8.5), and so does
 * refused data even while it is retried: a request or response the provider or the batch writer refused
 * (`bad_request`, `response_shape`, `response_too_large`) and a missing exchange rate (§3.5, §6.6.3, §8.8.4:
 * "the source shows Hata with that code"). A provider that is only unavailable or rate-limited stays
 * `connected` and shows "Gecikti" once its data is late.
 */
export function businessPullFailureShowsError(failure: PullFailure): boolean {
  return failure.permanent || failure.capImmediately === true || failure.code === "fx_rate_missing";
}

/**
 * Thrown by a provider (and by the key read) with a classified failure. Its message is the mapped text, so
 * logging the error never carries a provider body.
 */
export class BusinessPullError extends Error {
  readonly failure: PullFailure;
  constructor(failure: PullFailure) {
    super(failure.message);
    this.name = "BusinessPullError";
    this.failure = failure;
  }
}

/**
 * When to try again after a failure. `failureCount` is the count **before** this failure, so the first
 * failure waits 5 minutes: 5, 10, 20, 40, 80, 160, 320 minutes, then 6 hours. A `Retry-After` is honored up
 * to 24 hours (never shorter than the backoff). Permanent failures return null.
 */
export function businessPullRetryAt(f: PullFailure, failureCount: number, now: Date): Date | null {
  if (f.permanent) return null;
  if (f.capImmediately) return new Date(now.getTime() + BUSINESS_PULL_BACKOFF_CAP_MS);
  const count = Number.isFinite(failureCount) && failureCount > 0 ? Math.floor(failureCount) : 0;
  const backoff = Math.min(BUSINESS_PULL_BACKOFF_CAP_MS, BUSINESS_PULL_BACKOFF_BASE_MS * 2 ** Math.min(count, 7));
  const delay = typeof f.retryAfterMs === "number" && Number.isFinite(f.retryAfterMs)
    ? Math.max(backoff, Math.min(BUSINESS_PULL_RETRY_AFTER_MAX_MS, f.retryAfterMs))
    : backoff;
  return new Date(now.getTime() + delay);
}

// ---------------------------------------------------------------------------
// §8.4 Windows and backfill
// ---------------------------------------------------------------------------

/** Days of the regular window: the last 7 days are re-read on every pull (BUSINESS_RESEND_DAYS). */
export const BUSINESS_PULL_RESEND_DAYS = 7;
/**
 * An outage extends the regular window back to the day after the last data, at most this many days; the outage's older
 * days are read as resend windows (`pullOutageGap`).
 */
export const BUSINESS_PULL_MAX_REGULAR_DAYS = 92;
/** Largest window (Adapty `filters.date` range and the ingest limit `windowMaxDays`). */
export const BUSINESS_PULL_MAX_WINDOW_DAYS = 31;

export interface BusinessPullWindow {
  kind: "regular" | "resend" | "backfill";
  from: BusinessDay;
  to: BusinessDay;
}

export interface BusinessPullWindowsInput {
  /** Yesterday in the finance time zone (`asOfDay(now, tz)`): today's partial day is never pulled. */
  asOfDay: BusinessDay;
  lastDataDay: BusinessDay | null;
  backfillFrom: BusinessDay | null;
  /** Oldest day the backfill pulled so far; null = not started. */
  backfillCursor: BusinessDay | null;
  /**
   * Fork (finance): "Şu günden yeniden çek" (`resend_from`): the oldest day still to be read again. The pull keeps it
   * as a cursor: each claim re-reads from it and the outcome write moves it past what was read (`nextResendFrom`).
   */
  resendFrom?: BusinessDay | null;
  /** The oldest day the batch writer accepts (`UTC today − 400`, §6.6.4); a re-read never starts before it. */
  oldestDay?: BusinessDay | null;
  /** Chunk size, 1 to 31; 31 by default. Adapty always uses 31 (every series answers a whole window; no per-day fallback). */
  maxWindowDays?: number;
}

function chunkSize(maxWindowDays: number | undefined): number {
  if (maxWindowDays === undefined) return BUSINESS_PULL_MAX_WINDOW_DAYS;
  if (!Number.isInteger(maxWindowDays) || maxWindowDays < 1 || maxWindowDays > BUSINESS_PULL_MAX_WINDOW_DAYS) {
    throw new Error(`maxWindowDays must be a whole number from 1 to ${BUSINESS_PULL_MAX_WINDOW_DAYS}`);
  }
  return maxWindowDays;
}

/** The regular window's first day (`asOfDay − 6`, or the day after the last data after an outage). */
export function regularPullFrom(input: Pick<BusinessPullWindowsInput, "asOfDay" | "lastDataDay">): BusinessDay {
  const resendFrom = addDays(input.asOfDay, -(BUSINESS_PULL_RESEND_DAYS - 1));
  const oldest = addDays(input.asOfDay, -(BUSINESS_PULL_MAX_REGULAR_DAYS - 1));
  let from = resendFrom;
  if (input.lastDataDay !== null) {
    const afterLast = addDays(input.lastDataDay, 1);
    if (afterLast < from) from = afterLast;
  }
  return from < oldest ? oldest : from;
}

/**
 * Fork (finance): the days of an outage longer than the regular window's 92 days (§8.4): from `lastDataDay + 1` (never
 * before `oldestDay`: older days cannot be written) to the day before the capped regular window, when that window
 * starts after the first of them; else null. No other window reaches those days (the backfill reads only below its
 * cursor) and the regular windows move `last_data_day` past them, so the claim re-reads them as resend windows
 * (`pullResendFrom`) and its outcome write keeps the gap in `resend_from` until every day of it was read. The gap's
 * last day goes into the system re-read row (`to`), so the source card does not count the unread days as covered
 * (review 1a decision 6).
 */
export function pullOutageGap(
  input: Pick<BusinessPullWindowsInput, "asOfDay" | "lastDataDay" | "oldestDay">,
): { from: BusinessDay; to: BusinessDay } | null {
  if (input.lastDataDay === null) return null;
  const regularFrom = regularPullFrom(input);
  const afterLast = addDays(input.lastDataDay, 1);
  const from = input.oldestDay && afterLast < input.oldestDay ? input.oldestDay : afterLast;
  return from < regularFrom ? { from, to: addDays(regularFrom, -1) } : null;
}

/** Fork (finance): the first day of an outage longer than 92 days (`pullOutageGap`), or null. */
export function pullOutageGapFrom(input: Pick<BusinessPullWindowsInput, "asOfDay" | "lastDataDay" | "oldestDay">): BusinessDay | null {
  return pullOutageGap(input)?.from ?? null;
}

/**
 * Fork (finance): the oldest day a claim reads again: the earlier of the owner's re-read day (`resendFrom`) and an
 * outage gap's first day (`pullOutageGapFrom`); null when neither waits. The resend windows start here, and the pull
 * passes it to `nextResendFrom`, so the cursor it stores after the claim covers the gap too.
 */
export function pullResendFrom(input: Pick<BusinessPullWindowsInput, "asOfDay" | "lastDataDay" | "oldestDay" | "resendFrom">): BusinessDay | null {
  const asked = input.resendFrom ?? null;
  const gap = pullOutageGapFrom(input);
  if (gap === null) return asked;
  return asked !== null && asked < gap ? asked : gap;
}

/**
 * The windows of one claim, in the order they are pulled (§8.4):
 * 1. **regular**: `[from, asOfDay]` (see `regularPullFrom`), split into chunks oldest first;
 * 2. **resend** ("Şu günden yeniden çek", and the days of an outage longer than the regular window's 92 days):
 *    `[pullResendFrom, regularFrom − 1]`, oldest first, in chunks of the same size, never before `oldestDay`; empty
 *    when the asked day lies inside the regular window (re-read on every pull anyway);
 * 3. **backfill**, newest to oldest: each chunk ends the day before the cursor (or before the regular window
 *    when the backfill has not started) and starts at `max(backfillFrom, end − (size − 1))`; it is finished when
 *    the cursor reaches `backfillFrom`.
 * The claim takes windows in this order until its request budget ends; a window is never split.
 */
export function pullWindows(input: BusinessPullWindowsInput): BusinessPullWindow[] {
  const size = chunkSize(input.maxWindowDays);
  const windows: BusinessPullWindow[] = [];
  const regularFrom = regularPullFrom(input);
  for (let from = regularFrom; from <= input.asOfDay; from = addDays(from, size)) {
    const end = addDays(from, size - 1);
    windows.push({ kind: "regular", from, to: end < input.asOfDay ? end : input.asOfDay });
  }
  const resendFrom = pullResendFrom(input);
  if (resendFrom) {
    const last = addDays(regularFrom, -1);
    let from = input.oldestDay && resendFrom < input.oldestDay ? input.oldestDay : resendFrom;
    for (; from <= last; from = addDays(from, size)) {
      const end = addDays(from, size - 1);
      windows.push({ kind: "resend", from, to: end < last ? end : last });
    }
  }
  if (input.backfillFrom !== null) {
    let next = addDays(input.backfillCursor ?? regularFrom, -1);
    // A cursor is never newer than the regular window: backfill only reaches below what the regular pull reads.
    if (next >= regularFrom) next = addDays(regularFrom, -1);
    while (next >= input.backfillFrom) {
      const start = addDays(next, -(size - 1));
      const from = start < input.backfillFrom ? input.backfillFrom : start;
      windows.push({ kind: "backfill", from, to: next });
      next = addDays(from, -1);
    }
  }
  return windows;
}

/**
 * The backfill progress the sources screen shows ("183 günün 41'i tamam"): days from the cursor (or from the
 * regular window when the backfill has not started) to `asOfDay`, over days from `backfillFrom` to `asOfDay`.
 * `unreadDays` are days an outage gap's re-read has not reached yet (review 1a decision 6): those inside the done range
 * do not count as done. Null when no backfill was asked for.
 */
export function backfillProgress(
  input: Omit<BusinessPullWindowsInput, "maxWindowDays">,
  unreadDays: readonly BusinessDay[] = [],
): { doneDays: number; totalDays: number } | null {
  if (input.backfillFrom === null) return null;
  const totalDays = Math.max(0, dayDiff(input.asOfDay, input.backfillFrom) + 1);
  const reached = input.backfillCursor ?? (input.lastDataDay === null ? null : regularPullFrom(input));
  if (reached === null) return { doneDays: 0, totalDays };
  const doneFrom = reached > input.backfillFrom ? reached : input.backfillFrom;
  const unread = new Set(unreadDays.filter((day) => day >= doneFrom && day <= input.asOfDay)).size;
  const doneDays = Math.max(0, Math.min(totalDays, dayDiff(input.asOfDay, reached) + 1) - unread);
  return { doneDays, totalDays };
}

/**
 * Fork (finance): where "Şu günden yeniden çek" stands after a claim pulled the first `fetched` of its `windows`
 * (they are pulled in order, so the fetched ones are a prefix); `resendFrom` is the claim's re-read start
 * (`pullResendFrom`: the owner's day or an outage gap, whichever is earlier). The next unread resend window's first
 * day becomes the new cursor; with every resend window read the re-read is done (null), provided the regular window,
 * which re-reads the last days, was read too. A claim that planned or read nothing (no windows: the key or the
 * provider failed first) leaves the cursor where it was.
 */
export function nextResendFrom(input: {
  resendFrom: BusinessDay | null;
  windows: readonly BusinessPullWindow[];
  fetched: number;
}): BusinessDay | null {
  if (input.resendFrom === null) return null;
  if (input.windows.length === 0) return input.resendFrom;
  const pending = input.windows.slice(Math.max(0, input.fetched));
  const nextResend = pending.find((window) => window.kind === "resend");
  if (nextResend) return nextResend.from;
  return pending.some((window) => window.kind === "regular") ? input.resendFrom : null;
}

/**
 * Fork (finance): the re-read progress a source card shows. `startedFrom` is the day the owner asked for (the newest
 * request at or before the cursor); `resendFrom` is the cursor, the oldest day not read again yet. Days before the
 * cursor are done; the total runs to yesterday. Null when no re-read waits.
 */
export function resendProgress(input: {
  asOfDay: BusinessDay;
  resendFrom: BusinessDay | null;
  startedFrom: BusinessDay | null;
}): { from: BusinessDay; doneDays: number; totalDays: number } | null {
  if (input.resendFrom === null) return null;
  const from = input.startedFrom !== null && input.startedFrom <= input.resendFrom ? input.startedFrom : input.resendFrom;
  const totalDays = Math.max(1, dayDiff(input.asOfDay, from) + 1);
  const doneDays = Math.max(0, Math.min(totalDays, dayDiff(input.resendFrom, from)));
  return { from, doneDays, totalDays };
}

// ---------------------------------------------------------------------------
// The provider contract of the pull (§8.1: providers own their protocol; shared code sees only batches)
// ---------------------------------------------------------------------------

/** `fetch`, injected in tests. */
export type BusinessPullFetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface BusinessPullWindowInput {
  /** The resolved source key, kept in a local variable for one claim and never logged. */
  apiKey: string;
  /**
   * Fork (finance) AppsFlyer and AdMob (doc §8.9, §8.10): the provider app the source reads (`provider_app_id`); null for
   * other sources.
   */
  appId?: string | null;
  /** Fork (finance) DigitalOcean (doc §8.11): the source id (the preview's once-a-day memory) and its project names. */
  sourceId?: string;
  projectNames?: readonly string[] | null;
  /** The finance time zone; the provider asks for days in it. */
  timeZone: string;
  /** `business_data_sources.field_mapping`, parsed by the provider (§8.8.3). */
  fieldMapping: unknown;
  window: { from: BusinessDay; to: BusinessDay };
  batchKey: string;
  signal: AbortSignal;
  fetcher?: BusinessPullFetcher;
  /** Per-claim state from `createClaimState` (for example a provider's one in-pass `Retry-After` wait). */
  claimState: object;
}

/**
 * One server-pull provider (only Adapty in phase 1a; H1: there is no Apple module). Methods may throw a
 * `BusinessPullError`; anything else thrown by `pullWindow` is treated as an unrecognized response.
 */
/**
 * What a provider answers for one window: the batch, and (Fork (finance) DigitalOcean, doc §8.11) optionally what it
 * replaces (`{ ledger: false, measures: [] }`: a month without an invoice and without a readable preview writes and
 * zeroes nothing) and a `proof` for the source card (`scope_proof`, merged by the success write; no value, no figure).
 */
export type BusinessPulledBatch = NormalizedBusinessBatch & {
  replaces?: BusinessIngestReplaces;
  proof?: Record<string, unknown>;
};

export interface BusinessPullProvider {
  /** Chunk size for `pullWindows` (§8.4: at most 31; Adapty always answers 31, there is no per-day fallback). */
  maxWindowDays(fieldMapping: unknown): number;
  /** Requests one window costs, so a claim never splits a window across its request budget. */
  requestsForWindow(fieldMapping: unknown, window: { from: BusinessDay; to: BusinessDay }): number;
  createClaimState(): object;
  pullWindow(input: BusinessPullWindowInput): Promise<BusinessPulledBatch>;
  /** Fork (finance) phase 2: the returns reads (cohorts per campaign, the funnel per install day); absent = none. */
  returns?: BusinessPullReturnsReader;
  /**
   * Fork (finance) AppsFlyer (doc §8.9): the zone of the provider's report days. The claim's yesterday and windows are
   * taken in it (AppsFlyer: "UTC"); absent = the finance time zone (Adapty asks for its days in that zone).
   */
  reportTimeZone?: string;
  /** Requests a claim may spend on windows, below the pull service's budget (AppsFlyer: 6 report calls a claim). */
  claimRequestBudget?: number;
  /**
   * Windows shorter than this many days are widened (`widenPullWindows`), so the provider never uses its short-range
   * quota (AppsFlyer: ranges of 2 days or less share one call a minute per app; 3 or more use the daily quota).
   */
  minWindowDays?: number;
  /**
   * Fork (finance) DigitalOcean (doc §8.11): the provider books whole months (one row dated the month's 1st), so the
   * claim's windows become whole months (`monthAlignPullWindows`) and the previous month is re-read every day.
   */
  monthAlignedWindows?: boolean;
  /**
   * Fork (finance) AdMob and DigitalOcean (design note §2.4): the source owns its money from its history start
   * (`backfill_from`), so the claim reads nothing before it (`clipPullWindowsToHistory`, or the month bound of
   * `monthAlignPullWindows`): the regular week, an outage gap or the previous month never book days the owner may still
   * have typed by hand.
   */
  readsFromHistoryStart?: boolean;
}

/**
 * Fork (finance) AdMob (design note §2.4): the windows from `from` on (the source's history start): a window that ends
 * before it is dropped, one that starts before it starts at it. Unchanged without a history start.
 */
export function clipPullWindowsToHistory(windows: readonly BusinessPullWindow[], from: BusinessDay | null | undefined): BusinessPullWindow[] {
  if (!from) return [...windows];
  return windows.flatMap((window) => (window.to < from ? [] : [{ ...window, from: window.from < from ? from : window.from }]));
}

/** The months a day range touches, oldest first. */
function monthsOf(from: BusinessDay, to: BusinessDay): BusinessMonth[] {
  const months: BusinessMonth[] = [];
  for (let month = businessMonthOfDay(from); month <= businessMonthOfDay(to); month = businessAddMonths(month, 1)) months.push(month);
  return months;
}

/**
 * Fork (finance) DigitalOcean (doc §8.11.4): the claim's windows as whole UTC months, for a provider that books one row
 * per month (dated its 1st). Each window becomes the months it touches, from the month's 1st to its last day or
 * `asOfDay`, whichever is earlier; a month already planned is not planned again (the first window's kind wins). The
 * regular windows also take the month before `asOfDay`'s month, so it is re-read every day (its invoice replaces the
 * estimate in place the day it is read; an invoiced month reads the same total again and writes nothing). Months whose
 * 1st lies before `oldestDay` (the batch writer's 400-day floor) are dropped, and so are months before `historyFrom`'s month
 * (the source's history start, for a provider that reads from it, design note §2.4). Regular and resend months run oldest first;
 * backfill months newest first, so the backfill cursor (the oldest first day fetched) and the re-read cursor (the first
 * unread resend window's first day) stay first days and never skip a month.
 */
export function monthAlignPullWindows(
  windows: readonly BusinessPullWindow[],
  bounds: { asOfDay: BusinessDay; oldestDay?: BusinessDay | null; historyFrom?: BusinessDay | null },
): BusinessPullWindow[] {
  const planned = new Set<BusinessMonth>();
  const aligned: BusinessPullWindow[] = [];
  // A source that owns its money from its history start reads no month before that start's month (design note §2.4).
  const firstMonth = bounds.historyFrom ? businessMonthOfDay(bounds.historyFrom) : null;
  const add = (kind: BusinessPullWindow["kind"], month: BusinessMonth) => {
    const from = businessMonthFirstDay(month);
    if (planned.has(month) || from > bounds.asOfDay || (bounds.oldestDay && from < bounds.oldestDay) || (firstMonth && month < firstMonth)) return;
    planned.add(month);
    const last = businessMonthLastDay(month);
    aligned.push({ kind, from, to: last < bounds.asOfDay ? last : bounds.asOfDay });
  };
  const regular = windows.filter((window) => window.kind === "regular");
  const previous = businessAddMonths(businessMonthOfDay(bounds.asOfDay), -1);
  if (regular.length > 0) {
    const first = regular.reduce((min, window) => (window.from < min ? window.from : min), regular[0]!.from);
    const start = businessMonthFirstDay(previous) < first ? businessMonthFirstDay(previous) : first;
    for (const month of monthsOf(start, bounds.asOfDay)) add("regular", month);
  }
  for (const window of windows) {
    if (window.kind === "resend") for (const month of monthsOf(window.from, window.to)) add("resend", month);
    if (window.kind === "backfill") for (const month of monthsOf(window.from, window.to).reverse()) add("backfill", month);
  }
  return aligned;
}

/**
 * Fork (finance) AppsFlyer (doc §8.9): every window shorter than `minDays` grows to `minDays` days: later days first (they
 * are read again anyway; never past `asOfDay`), then earlier ones (never before `oldestDay`). Only a regular window can
 * reach `asOfDay`, so a resend or backfill window keeps its first day and the re-read and backfill cursors, which read
 * first days, are unchanged. A batch is authoritative for its window, so a day read by two windows is written twice with
 * the same values.
 */
export function widenPullWindows(
  windows: readonly BusinessPullWindow[],
  minDays: number,
  bounds: { asOfDay: BusinessDay; oldestDay?: BusinessDay | null },
): BusinessPullWindow[] {
  if (!Number.isInteger(minDays) || minDays < 1 || minDays > BUSINESS_PULL_MAX_WINDOW_DAYS) {
    throw new Error(`minWindowDays must be a whole number from 1 to ${BUSINESS_PULL_MAX_WINDOW_DAYS}`);
  }
  return windows.map((window) => {
    const short = minDays - (dayDiff(window.to, window.from) + 1);
    if (short <= 0) return window;
    const forward = Math.min(short, Math.max(0, dayDiff(bounds.asOfDay, window.to)));
    let from = addDays(window.from, -(short - forward));
    if (bounds.oldestDay && from < bounds.oldestDay) from = bounds.oldestDay;
    return { ...window, from, to: addDays(window.to, forward) };
  });
}

// ---------------------------------------------------------------------------
// Fork (finance) phase 2: the returns reads of a claim (§8.8.2 phase-2 rows, §4.4 cohorts, §4.7 funnel)
// ---------------------------------------------------------------------------

/** What every returns read gets: the claim's key, zone, signal, fetcher and per-claim state (one 429 wait a claim). */
export interface BusinessPullReturnsCallInput {
  apiKey: string;
  timeZone: string;
  signal: AbortSignal;
  fetcher?: BusinessPullFetcher;
  claimState: object;
  /** The source's field mapping (the screen revenue read picks its money fields from it). */
  fieldMapping?: unknown;
}

/**
 * The phase-2 reads of a server-pull provider. Each read is one request (`requestsPerRead`) and returns rows of the
 * batch writer's shape; the pull service plans the reads (`businessReturnsPlan`), keeps them inside the claim's request
 * and time budget and writes them through the batch writer (`pull-returns.ts`). Errors are `BusinessPullError`s.
 */
export interface BusinessPullReturnsReader {
  /** Requests one read costs (Adapty: one cohort request per campaign and install range, one funnel request per day). */
  requestsPerRead: number;
  /** Whether a campaign's attribution key can be read (Adapty: the batch writer's id pattern, never Apple's test id). */
  readableCampaignKey(key: string): boolean;
  /**
   * One campaign's cohorts for an install range: scope `campaign` rows for the ages that are final on `asOfDay`, a
   * day without any install of the campaign included (zero rows), so every final day of the range is on record.
   */
  campaignCohorts(input: BusinessPullReturnsCallInput & {
    campaignKey: string;
    installFrom: BusinessDay;
    installTo: BusinessDay;
    asOfDay: BusinessDay;
    /** Fork (finance) phase 3: the ages to read; the return ages when absent (the long-term reads pass 60 and the long ages). */
    ages?: readonly number[];
  }): Promise<NormalizedBusinessBatch["cohorts"]>;
  /**
   * Fork (finance) phase 3 (`pull-long-term.ts`): every install of the app (scope `all`, no campaign filter) for an install
   * range, the ages that are final on `asOfDay`, a day without any install included (zero rows): the product's long-term
   * multiplier. Absent = the provider makes no long-term reads (neither the app's nor the campaigns' long ages).
   */
  appCohorts?(input: BusinessPullReturnsCallInput & {
    installFrom: BusinessDay;
    installTo: BusinessDay;
    asOfDay: BusinessDay;
    ages: readonly number[];
  }): Promise<NormalizedBusinessBatch["cohorts"]>;
  /**
   * One install day's funnel, every campaign at once: `trials_started_by_install` and `new_paid_by_install` per campaign
   * key, and the app's `installs` of the day (no campaign; written even when 0, it records the read). Only these metrics.
   */
  installDayFunnel(input: BusinessPullReturnsCallInput & { installDay: BusinessDay }): Promise<NormalizedBusinessBatch["measures"]>;
  /**
   * Fork (finance) phase-2 integration, decision 2: one Adapty screen's revenue for a day range (at most 31 days): a
   * `screen_revenue_net` and a `screen_revenue_gross` row per day of the range (0 kept), named by the screen's id.
   * Absent = the provider reads no screens.
   */
  screenRevenue?(input: BusinessPullReturnsCallInput & {
    filter: BusinessScreenFilter;
    externalId: string;
    from: BusinessDay;
    to: BusinessDay;
  }): Promise<NormalizedBusinessBatch["measures"]>;
  /**
   * Fork (finance) plan 2026-12-04 Faz 1 (`pull-insights.ts`, doc §8.8.8): one insight read (cohort curves and the
   * provider's forecast, a cohort month's retention, a day range of billing events, a keyword week), its rows for the
   * insight writer. Absent = the provider makes no insight reads.
   */
  insight?(input: BusinessPullReturnsCallInput & { read: BusinessInsightRead; asOfDay: BusinessDay }): Promise<BusinessInsightRows>;
}

/** A cohort value is final N full days after the install day (§8.8.1): younger install days have none yet. */
export const BUSINESS_COHORT_FIRST_FINAL_AGE: number = BUSINESS_RETURN_AGES[0];
/**
 * Install days are re-read daily until this old: the last return age (60) plus one day, so a day-60 value Adapty still
 * marks open (`currently_active_period`) on its first final day is read once more. Older days are read once.
 */
export const BUSINESS_COHORT_REREAD_DAYS: number = BUSINESS_RETURN_AGES[BUSINESS_RETURN_AGES.length - 1] + 1;
/** Older install days are read in ranges of at most this many days: past day 60 a segment grows by one value a day. */
export const BUSINESS_COHORT_BACKFILL_CHUNK_DAYS = 31;
/** The funnel of an install day is read daily while the day is this young: trials still convert (§8.8.1). */
export const BUSINESS_FUNNEL_REREAD_DAYS = 30;
/** Installs are attributed up to this many days after a campaign's last tap (Apple Ads' attribution window). */
export const BUSINESS_FUNNEL_ATTRIBUTION_DAYS = 30;

/** A campaign whose returns an Adapty source reads: an ad campaign of the source's product with a unique key. */
export interface BusinessReturnsCampaign {
  campaignId: string;
  /** Adapty's `attribution_campaign` value: `attribution_key`, else the external id (the Apple Ads campaign id). */
  key: string;
  firstSeenDay: BusinessDay;
  lastSeenDay: BusinessDay;
}

export type BusinessReturnsItem =
  // Fork (finance) phase 3 (`pull-long-term.ts`): `ages` marks a long-term read (absent = the return ages), and a long-term
  // read with `campaignKey` null reads the app's every install (scope `all`, the product's multiplier, `appCohorts`).
  | { kind: "cohort"; campaignKey: string | null; installFrom: BusinessDay; installTo: BusinessDay; backfill: boolean; ages?: readonly number[] }
  | { kind: "funnel"; installDay: BusinessDay; backfill: boolean }
  | { kind: "screen"; screenKey: string; filter: BusinessScreenFilter; from: BusinessDay; to: BusinessDay; backfill: boolean }
  // Fork (finance) plan 2026-12-04 Faz 1 (`pull-insights.ts`): an insight read, after every returns read of the day.
  | { kind: "insight"; insight: BusinessInsightRead; backfill: boolean };

/** One read's identity within a day (the pull service's progress keys). */
export function businessReturnsItemKey(item: BusinessReturnsItem): string {
  if (item.kind === "insight") return `insight:${businessInsightReadKey(item.insight)}`;
  if (item.kind === "screen") return `screen:${item.screenKey}:${item.from}:${item.to}`;
  if (item.kind === "funnel") return `funnel:${item.installDay}`;
  // Fork (finance) phase 3: the app's long-term read, and a campaign's (`:long`), never share a phase-2 read's key.
  if (item.campaignKey === null) return `app:${item.installFrom}:${item.installTo}`;
  return `cohort:${item.campaignKey}:${item.installFrom}:${item.installTo}${item.ages ? ":long" : ""}`;
}

/**
 * Fork (finance) review 2, decision D: the instant a read of `item` made earlier today must be made again after
 * (`businessReturnsReadAfter` on the newest day it reads): an owner's re-pull that reaches its days (a cohort read
 * reaches 60 days back), or for a screen its last mapping change (`screenMappedAt` by screen id). Null = a read made
 * today stands.
 */
export function businessReturnsItemReadAfter(
  requests: readonly BusinessReturnsRereadRequest[],
  item: BusinessReturnsItem,
  screenMappedAt?: ReadonlyMap<string, Date | null>,
): number | null {
  if (item.kind === "cohort") {
    // Fork (finance) phase 3: a long-term read reaches as far back as its oldest age (a 365-day value holds 365 days).
    const ages = item.ages ?? BUSINESS_RETURN_AGES;
    return businessReturnsReadAfter(requests, item.installTo, { reachDays: Math.max(...ages) });
  }
  if (item.kind === "funnel") return businessReturnsReadAfter(requests, item.installDay);
  // Fork (finance) plan 2026-12-04 Faz 1: an insight read made today stands (the owner's re-pull is about the ledger days).
  if (item.kind === "insight") return null;
  return businessReturnsReadAfter(requests, item.to, { floor: screenMappedAt?.get(item.screenKey) ?? null });
}

// ---------------------------------------------------------------------------
// Fork (finance) phase-2 integration, decision 2: the screen revenue reads (campaign money, §4.9, §8.8.2)
// ---------------------------------------------------------------------------

/** A screen's last days are read again every day, as the regular window re-sends its days (§6.6.4). */
export const BUSINESS_SCREEN_REREAD_DAYS = BUSINESS_RESEND_DAYS;
/** Older days of a campaign are read once, in ranges of at most this many days (the writer's window limit). */
export const BUSINESS_SCREEN_BACKFILL_CHUNK_DAYS = 31;

/** An Adapty screen a Paperclip campaign's money settings name, with the campaign's days. */
export interface BusinessReturnsScreen {
  screenId: string;
  /** The screen's id in Adapty (`business_campaigns.external_id`), the key of its rows. */
  key: string;
  filter: BusinessScreenFilter;
  /** The campaign's start date; null = none (only the re-read days are read). */
  startDay: BusinessDay | null;
  /** The campaign's target date, else the day it was completed; null = open. */
  endDay: BusinessDay | null;
  /**
   * Fork (finance) review 2, decision D: for a campaign without a start date, the oldest older day the screen already holds
   * from this source. Its older days start there, so days written before a new filter or an owner's re-pull are read again;
   * null or absent = none (only the re-read days are read).
   */
  heldFrom?: BusinessDay | null;
}

/**
 * Fork (finance) review 2, decision D: an owner's "Şu günden yeniden çek" of a server-pull source (the
 * `business_finance.resend_requested` activity row): the day asked for, and when (`requestedAt` of the row, the
 * application clock; else the row's time).
 */
export interface BusinessReturnsRereadRequest {
  from: BusinessDay;
  at: Date;
}

/**
 * Fork (finance) review 2, decision D: the instant a returns row of `day` must have been read after to count as read, or
 * null when nothing asks for it again: the newest re-pull whose day reaches `day`, and `floor` (a screen's `mapped_at`: a
 * screen whose filter changed is read again). `reachDays`: a cohort row of an install day holds the purchases of the
 * following days up to its age, so a re-pull from F reaches the install days from F − 60 (`BUSINESS_RETURN_AGES`' last).
 * A provider recalculation (for example Apple's Small Business Program entered in Adapty) thus reaches every row the
 * re-pull's days changed; once read again (the batch writer marks a row it read again even when its value stayed), the
 * day counts as read for good.
 */
export function businessReturnsReadAfter(
  requests: readonly BusinessReturnsRereadRequest[],
  day: BusinessDay,
  options: { floor?: Date | null; reachDays?: number } = {},
): number | null {
  let after = options.floor ? options.floor.getTime() : null;
  const reach = options.reachDays ?? 0;
  for (const request of requests) {
    if (addDays(request.from, -reach) > day) continue;
    const at = request.at.getTime();
    if (Number.isFinite(at) && (after === null || at > after)) after = at;
  }
  return after;
}

/**
 * The screen reads of a day (one request each): per screen, its **re-read** of the campaign's days among the last 7 (up to
 * `asOfDay`; a screen of a campaign that has not started or ended long ago has none) and its **backfill** of the older
 * campaign days, newest first, in ranges of at most 31 days that still miss a day (`screenDaysRead`: the days holding the
 * screen's `screen_revenue_net` row from this source, read after a filter change or a re-pull that reaches them). A
 * campaign without a start date has no backfill beyond the days its screen already holds (`heldFrom`, review 2 decision
 * D): its screens are read from the week before they were first read on. Nothing older than `oldestDay` (the batch
 * writer's limit).
 */
export function businessScreenReturnsPlan(input: {
  asOfDay: BusinessDay;
  screens: readonly BusinessReturnsScreen[];
  screenDaysRead: ReadonlyMap<string, ReadonlySet<BusinessDay>>;
  oldestDay?: BusinessDay | null;
}): { rereads: BusinessReturnsItem[]; backfill: BusinessReturnsItem[] } {
  const rereads: BusinessReturnsItem[] = [];
  const backfill: BusinessReturnsItem[] = [];
  const rereadFrom = addDays(input.asOfDay, -(BUSINESS_SCREEN_REREAD_DAYS - 1));
  const screens = [...input.screens].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const screen of screens) {
    const to = screen.endDay !== null && screen.endDay < input.asOfDay ? screen.endDay : input.asOfDay;
    let from = screen.startDay ?? screen.heldFrom ?? rereadFrom;
    if (input.oldestDay && from < input.oldestDay) from = input.oldestDay;
    if (from > to) continue;
    const base = { kind: "screen" as const, screenKey: screen.key, filter: screen.filter };
    const recentFrom = from > rereadFrom ? from : rereadFrom;
    if (recentFrom <= to) rereads.push({ ...base, from: recentFrom, to, backfill: false });
    const read = input.screenDaysRead.get(screen.screenId);
    const olderTo = addDays(rereadFrom, -1) < to ? addDays(rereadFrom, -1) : to;
    for (let end = olderTo; end >= from;) {
      const start = addDays(end, -(BUSINESS_SCREEN_BACKFILL_CHUNK_DAYS - 1)) > from ? addDays(end, -(BUSINESS_SCREEN_BACKFILL_CHUNK_DAYS - 1)) : from;
      let missing = false;
      for (let day = start; day <= end && !missing; day = addDays(day, 1)) missing = !read?.has(day);
      if (missing) backfill.push({ ...base, from: start, to: end, backfill: true });
      end = addDays(start, -1);
    }
  }
  return { rereads, backfill };
}

/**
 * The install days a day's plan looks at: from `from` (the returns look-back, never before the batch writer's oldest
 * day) to `asOfDay`; days up to `cohortBackfillTo` are read once (when no day-60 row holds them), days up to
 * `funnelBackfillTo` likewise (when no funnel row holds them). The marker queries use the same ranges.
 */
export function businessReturnsRanges(input: { asOfDay: BusinessDay; oldestDay?: BusinessDay | null; lookbackDays?: number }): {
  from: BusinessDay;
  cohortRereadFrom: BusinessDay;
  cohortRereadTo: BusinessDay;
  cohortBackfillTo: BusinessDay;
  funnelRereadFrom: BusinessDay;
  funnelBackfillTo: BusinessDay;
} {
  const lookback = input.lookbackDays ?? BUSINESS_RETURN_LOOKBACK_DAYS;
  const start = addDays(input.asOfDay, -(lookback - 1));
  const from = input.oldestDay && input.oldestDay > start ? input.oldestDay : start;
  const cohortRereadFrom = addDays(input.asOfDay, -BUSINESS_COHORT_REREAD_DAYS);
  const funnelRereadFrom = addDays(input.asOfDay, -(BUSINESS_FUNNEL_REREAD_DAYS - 1));
  return {
    from,
    cohortRereadFrom,
    cohortRereadTo: addDays(input.asOfDay, -BUSINESS_COHORT_FIRST_FINAL_AGE),
    cohortBackfillTo: addDays(cohortRereadFrom, -1),
    funnelRereadFrom,
    funnelBackfillTo: addDays(funnelRereadFrom, -1),
  };
}

export interface BusinessReturnsPlanInput {
  asOfDay: BusinessDay;
  campaigns: readonly BusinessReturnsCampaign[];
  /**
   * Campaign id → install days of the backfill range that already hold this source's day-60 row (zero rows too), read
   * after any owner's re-pull that reaches them (review 2, decision D: a day read before it is read again).
   */
  cohortDaysRead: ReadonlyMap<string, ReadonlySet<BusinessDay>>;
  /** Install days of the funnel backfill range whose funnel was read (the app's `installs` row), after any re-pull of them. */
  funnelDaysRead: ReadonlySet<BusinessDay>;
  /** The oldest day the batch writer accepts (`UTC today − 400`, §6.6.4). */
  oldestDay?: BusinessDay | null;
  lookbackDays?: number;
}

const laterDay = (a: BusinessDay, b: BusinessDay) => (a > b ? a : b);
const earlierDay = (a: BusinessDay, b: BusinessDay) => (a < b ? a : b);

/**
 * The returns reads of a day, in the order a claim takes them (one request each; the claim takes them in this order
 * until its request or time budget ends and the next passes go on, §8.3):
 * 1. **cohort re-reads**, one per campaign: install days `[asOfDay − 61, asOfDay − 7]` clipped to the days the campaign
 *    was seen (a day younger than 7 days has no final value; a day is re-read until its day-60 value is final, plus
 *    one day for Adapty's open flag);
 * 2. **funnel re-reads**, newest first: install days of the last 30 days, from the first day any campaign was seen to
 *    30 days after the last (the attribution window);
 * 3. **cohort backfill** (older install days of the look-back, read once): per campaign, newest first, ranges of at
 *    most 31 days that still miss a day-60 row from this source;
 * 4. **funnel backfill**: older install days of the same span without a funnel read, newest first.
 * No campaign, no read: without an ad campaign of the source's product there is nothing to attribute.
 */
export function businessReturnsPlan(input: BusinessReturnsPlanInput): BusinessReturnsItem[] {
  const ranges = businessReturnsRanges(input);
  const campaigns = [...input.campaigns].sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : a.campaignId < b.campaignId ? -1 : a.campaignId > b.campaignId ? 1 : 0);
  if (campaigns.length === 0) return [];
  const cohortRereads: BusinessReturnsItem[] = [];
  const cohortBackfill: BusinessReturnsItem[] = [];
  for (const campaign of campaigns) {
    const rereadFrom = laterDay(laterDay(campaign.firstSeenDay, ranges.cohortRereadFrom), ranges.from);
    const rereadTo = earlierDay(campaign.lastSeenDay, ranges.cohortRereadTo);
    if (rereadFrom <= rereadTo) {
      cohortRereads.push({ kind: "cohort", campaignKey: campaign.key, installFrom: rereadFrom, installTo: rereadTo, backfill: false });
    }
    const backfillFrom = laterDay(campaign.firstSeenDay, ranges.from);
    const read = input.cohortDaysRead.get(campaign.campaignId);
    for (let end = earlierDay(campaign.lastSeenDay, ranges.cohortBackfillTo); end >= backfillFrom;) {
      const start = laterDay(backfillFrom, addDays(end, -(BUSINESS_COHORT_BACKFILL_CHUNK_DAYS - 1)));
      let missing = false;
      for (let day = start; day <= end && !missing; day = addDays(day, 1)) missing = !read?.has(day);
      if (missing) cohortBackfill.push({ kind: "cohort", campaignKey: campaign.key, installFrom: start, installTo: end, backfill: true });
      end = addDays(start, -1);
    }
  }
  const firstSeen = campaigns.reduce((day, campaign) => earlierDay(day, campaign.firstSeenDay), campaigns[0]!.firstSeenDay);
  const lastSeen = campaigns.reduce((day, campaign) => laterDay(day, campaign.lastSeenDay), campaigns[0]!.lastSeenDay);
  const funnelTo = earlierDay(input.asOfDay, addDays(lastSeen, BUSINESS_FUNNEL_ATTRIBUTION_DAYS));
  const funnelFrom = laterDay(firstSeen, ranges.from);
  const funnelRereads: BusinessReturnsItem[] = [];
  const funnelBackfill: BusinessReturnsItem[] = [];
  for (let day = funnelTo; day >= funnelFrom; day = addDays(day, -1)) {
    if (day >= ranges.funnelRereadFrom) funnelRereads.push({ kind: "funnel", installDay: day, backfill: false });
    else if (!input.funnelDaysRead.has(day)) funnelBackfill.push({ kind: "funnel", installDay: day, backfill: true });
  }
  return [...cohortRereads, ...funnelRereads, ...cohortBackfill, ...funnelBackfill];
}

/**
 * Consecutive install days in runs of at most `maxDays` (the batch writer's window limit): one funnel batch per run,
 * authoritative for exactly the days it read.
 */
export function businessDayRuns(days: readonly BusinessDay[], maxDays: number = BUSINESS_INGEST_LIMITS.windowMaxDays): Array<{ from: BusinessDay; to: BusinessDay }> {
  const sorted = Array.from(new Set(days)).sort();
  const runs: Array<{ from: BusinessDay; to: BusinessDay }> = [];
  for (const day of sorted) {
    const last = runs[runs.length - 1];
    if (last && addDays(last.to, 1) === day && dayDiff(day, last.from) + 1 <= maxDays) last.to = day;
    else runs.push({ from: day, to: day });
  }
  return runs;
}
