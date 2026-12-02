/**
 * Fork (finance): the owner's actions on an existing source (doc/business-finance.md §6.2.5, §7.3, §7.5, §8.6):
 *
 * - key entry ("Anahtar girişi") for server-pull sources: `connectBusinessSource` (save a key or pick a vault secret),
 *   `testBusinessSource` ("Dene", a small Adapty read of yesterday, or for AppsFlyer the app list and yesterday's UTC
 *   report, doc §8.9; a pass stores the vault version it read) and
 *   `activateBusinessSource` ("Geçmişi doldur", only while the designated key is active, bound to this source alone,
 *   and after a passing "Dene" of its current version);
 * - `requestBusinessSourcePull` ("Şimdi çek") and `disconnectBusinessSource` ("Bağlantıyı kes", server pull or device);
 * - `requestBusinessSourceResend` ("Şu günden yeniden çek", owner decision of 2026-11-28: phase 1a). A server pull
 *   re-reads from that day to yesterday through the batch writer's update-in-place, its returns data too (review 2,
 *   decision D: cohorts, the funnel and screen revenue, `pull-returns.ts`); a device gets it back as `resumeFromDay` on
 *   `GET /device/status`.
 *
 * Every write runs in one transaction that locks the source row (company-scoped, 404 for another company's source),
 * writes one activity row (ids, modes, codes and days only: no amounts, names or secrets, H3/H11) and publishes it
 * after commit. A write that makes a server-pull source eligible, moves its deadline earlier or cancels it notifies the
 * pull queue first, inside the same transaction (§8.6). Writes that touch the company vault take the account-home
 * secret lock before the transaction (the documented lock order).
 */
import { and, eq } from "drizzle-orm";
import { withAccountHomeSecretMutationLock } from "@paperclipai/adapter-codex-local/server";
import { businessDataSources, companySecrets, type Db } from "@paperclipai/db";
import {
  BUSINESS_APPSFLYER_REPORT_TIME_ZONE,
  asOfDay,
  businessAddMonths,
  businessMonthFirstDay,
  businessMonthOfDay,
  businessResendRange,
  businessSourceReportTimeZone,
  localDay,
  type BusinessBackfillChoice,
  type BusinessDay,
  type BusinessSourceConnectBody,
  type BusinessSourceService,
  type BusinessSourceTestResult,
} from "@paperclipai/shared";
import { safeErrorCodes } from "../../db-errors.js";
import { HttpError } from "../../errors.js";
import { logger } from "../../middleware/logger.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { executeIssuePostCommitActions, type IssuePostCommitAction } from "../issues.js";
import { financeError, type BusinessFinanceSettingsRow } from "./access.js";
import { disconnectDevicePushSource } from "./device-setup.js";
import { readAdaptyDayTotals, type AdaptyRequestSpacer } from "./providers/adapty.js";
import { AppsflyerShapeError, readAppsflyerTest } from "./providers/appsflyer.js";
import { parseAdmobCredentials } from "./providers/google-oauth.js";
import { notifyBusinessPullSchedule } from "./pull-notifications.js";
import {
  BUSINESS_SOURCE_ERROR_MESSAGES,
  BusinessPullError,
  businessPullFailure,
  type BusinessPullFetcher,
} from "./pull-schedule.js";
import {
  businessSourceTestHolds,
  designatedSecretBindingProblem,
  releaseBusinessSourceKey,
  resolveBusinessSourceKey,
  saveBusinessSourceKey,
  type BusinessSourceKeySaveMode,
} from "./source-credentials.js";
import { loadBusinessManualOverlap } from "./source-coverage.js";
import { runAdmobTestRead, runDigitaloceanTestRead, serverSourceProofOf } from "./source-tests.js";
import {
  cleanBusinessSourceName,
  financeTimeZone,
  loadBusinessSource,
  type BusinessDataSourceRow,
  type FinanceDbExecutor,
  type FinanceTx,
} from "./sources.js";

type SettingsZone = Pick<BusinessFinanceSettingsRow, "timeZone"> | null;

/** "Dene" attempts per source and minute (§6.2.5, §8.8.7); the next one answers 429 with `Retry-After`. */
export const BUSINESS_SOURCE_TESTS_PER_MINUTE = 5;
const TEST_WINDOW_MS = 60_000;

function wrongMode(source: Pick<BusinessDataSourceRow, "mode">, message: string): never {
  throw financeError("source_wrong_mode", message, { mode: source.mode });
}

function assertServerPull(source: Pick<BusinessDataSourceRow, "mode">): void {
  if (source.mode !== "server_pull") wrongMode(source, "Bu işlem yalnız Paperclip'in kendisinin çektiği kaynaklarda var");
}

/** A pull holds the source while its lease has not expired (§8.3). */
function pullRunning(source: Pick<BusinessDataSourceRow, "leaseToken" | "leaseExpiresAt">, now: Date): boolean {
  return Boolean(source.leaseToken && source.leaseExpiresAt && source.leaseExpiresAt.getTime() > now.getTime());
}

async function updateSource(
  tx: FinanceTx,
  companyId: string,
  sourceId: string,
  patch: Partial<typeof businessDataSources.$inferInsert>,
): Promise<BusinessDataSourceRow> {
  const [row] = await tx
    .update(businessDataSources)
    .set(patch)
    .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, sourceId)))
    .returning();
  if (!row) throw financeError("not_found", "Kaynak bulunamadı");
  return row;
}

async function logSourceActivity(
  tx: FinanceTx,
  publications: ActivityPublication[],
  input: { companyId: string; userId: string; sourceId: string; action: string; details: Record<string, unknown> },
): Promise<void> {
  await logActivity(
    tx as unknown as Db,
    {
      companyId: input.companyId,
      actorType: "user",
      actorId: input.userId,
      action: input.action,
      entityType: "business_data_source",
      entityId: input.sourceId,
      details: { sourceId: input.sourceId, ...input.details },
    },
    publications,
  );
}

function publishAll(publications: ActivityPublication[]): void {
  for (const publication of publications) publishActivity(publication);
}

// ---------------------------------------------------------------------------
// Connect (§7.3 step 3)
// ---------------------------------------------------------------------------

/**
 * `POST /sources/:id/connect`: store a new key (create, or rotate Finance's own key) or pick a vault secret, bind it to
 * the source, and move the source to `setting_up` with the stored test cleared (`last_test_ok_at` and
 * `last_test_secret_version` null) and `next_pull_at = null`: a re-entered key pauses pulls until "Dene" passes and the
 * owner activates again (backfill progress is kept). The lease is cleared too, so a pull still running with the old key
 * drops its result. The secret lock is taken before the transaction.
 */
export async function connectBusinessSource(
  db: Db,
  input: { companyId: string; sourceId: string; userId: string; body: BusinessSourceConnectBody; settings: SettingsZone; now: Date },
): Promise<{ row: BusinessDataSourceRow; mode: BusinessSourceKeySaveMode; secretVersion: number }> {
  const { companyId, sourceId, userId, body, now } = input;
  const day = localDay(now, financeTimeZone(input.settings));
  const publications: ActivityPublication[] = [];
  const result = await withAccountHomeSecretMutationLock(undefined, companyId, () =>
    db.transaction(async (tx) => {
      const source = await loadBusinessSource(tx, companyId, sourceId, { forUpdate: true });
      if (source.mode !== "server_pull") wrongMode(source, "Anahtar yalnız Paperclip'in kendisinin çektiği kaynaklara girilir");
      assertConnectBody(source, body);
      const saved = await saveBusinessSourceKey(tx, { companyId, source, userId, body, day });
      // §8.6: a stale deadline is dropped; the queue hears of it before the write.
      await notifyBusinessPullSchedule(tx);
      const row = await updateSource(tx, companyId, sourceId, {
        secretId: saved.secretId,
        secretOrigin: saved.origin,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        connectionStatus: "setting_up",
        lastTestOkAt: null,
        lastTestSecretVersion: null,
        nextPullAt: null,
        leaseToken: null,
        leaseExpiresAt: null,
        failureCount: 0,
        statusCode: null,
        lastError: null,
        updatedAt: now,
      });
      await logSourceActivity(tx, publications, {
        companyId,
        userId,
        sourceId,
        action: "business_finance.source_key_saved",
        details: { mode: saved.mode, secretVersion: saved.secretVersion },
      });
      return { row, mode: saved.mode, secretVersion: saved.secretVersion };
    }),
  );
  publishAll(publications);
  return result;
}

/**
 * Fork (finance) AdMob and DigitalOcean (doc §8.10.2, §8.11.2), before anything is written: a DigitalOcean key comes with
 * its expiry date (the owner types the token's expiry, so "Süresi doluyor" warns in time) and is one printable word of
 * 20 to 500 characters without braces; an AdMob value typed by hand
 * (the paste fallback without an https address) must be Finance's credentials JSON
 * `{"v":1,"clientId","clientSecret","refreshToken"}`. 400 `invalid_body` with the field; the value is never echoed.
 */
function assertConnectBody(source: BusinessDataSourceRow, body: BusinessSourceConnectBody): void {
  if (source.service === "digitalocean" && !body.expiresAt) {
    throw financeError("invalid_body", "DigitalOcean anahtarının son kullanma tarihini yazın", { field: "expiresAt" });
  }
  // A DigitalOcean token is one printable word (`dop_v1_…`): no space, line break or JSON, which a header could not carry.
  if (source.service === "digitalocean" && "credentials" in body && !/^[\x21-\x7a\x7c\x7e]{20,500}$/.test(body.credentials.value)) {
    throw financeError("invalid_body", "DigitalOcean anahtarını boşluksuz, tek parça olarak yapıştırın", { field: "credentials", reason: "digitalocean_token" });
  }
  if (source.service === "admob" && "credentials" in body && parseAdmobCredentials(body.credentials.value) === null) {
    throw financeError("invalid_body", "AdMob bağlantısı istemci kimliği, istemci sırrı ve yenileme anahtarından oluşan JSON ile girilir", {
      field: "credentials",
      reason: "admob_credentials",
    });
  }
}

// ---------------------------------------------------------------------------
// "Dene" (§7.3 step 4, §8.8.7)
// ---------------------------------------------------------------------------

/**
 * In-memory limit of "Dene" attempts per source (one process; no timer: old attempts are dropped when the source is
 * tried again). `take` records an attempt, or answers how many seconds remain until the next one is allowed.
 */
export function createBusinessSourceTestLimiter(limit = BUSINESS_SOURCE_TESTS_PER_MINUTE, windowMs = TEST_WINDOW_MS) {
  const attempts = new Map<string, number[]>();
  return {
    take(sourceId: string, at: Date): { ok: true } | { ok: false; retryAfterSeconds: number } {
      const nowMs = at.getTime();
      const recent = (attempts.get(sourceId) ?? []).filter((time) => time > nowMs - windowMs && time <= nowMs);
      if (recent.length >= limit) {
        attempts.set(sourceId, recent);
        const oldest = Math.min(...recent);
        return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000)) };
      }
      recent.push(nowMs);
      attempts.set(sourceId, recent);
      return { ok: true };
    },
  };
}
export type BusinessSourceTestLimiter = ReturnType<typeof createBusinessSourceTestLimiter>;

/**
 * Services with a "Dene" read: Adapty (§8.8.7), since 2026-11-30 AppsFlyer (doc §8.9), and since 2026-12-01 AdMob and
 * DigitalOcean (doc §8.10.3, §8.11.3, `source-tests.ts`).
 */
const TESTABLE_SERVICES: ReadonlySet<string> = new Set(["adapty", "appsflyer", "admob", "digitalocean"]);

/**
 * The source "Dene" may run on (checked before the limit counts the attempt): a server-pull Adapty or AppsFlyer source
 * (409 `source_wrong_mode` otherwise) with a saved key (409 `secret_missing`).
 */
export async function loadTestableSource(executor: FinanceDbExecutor, companyId: string, sourceId: string): Promise<BusinessDataSourceRow> {
  const source = await loadBusinessSource(executor, companyId, sourceId);
  assertServerPull(source);
  if (!TESTABLE_SERVICES.has(source.service)) wrongMode(source, "Bu kaynak için deneme okuması yok");
  if (!source.secretId) throw financeError("secret_missing", "Önce bir anahtar kaydedin");
  return source;
}

/** The secret's latest version (no value): to tell whether the key changed while a test ran. */
async function secretVersionOf(executor: FinanceDbExecutor, companyId: string, secretId: string | null): Promise<number | null> {
  if (!secretId) return null;
  const [row] = await executor
    .select({ latestVersion: companySecrets.latestVersion })
    .from(companySecrets)
    .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.id, secretId)));
  return row?.latestVersion ?? null;
}

/**
 * The designated secret's metadata for activation (no value, no version material), read `FOR SHARE` inside the
 * activation's transaction: a vault rotation, archive or disable then waits for the activation to commit, or has
 * committed before this read and is seen. Null when the source names no secret or its row is gone.
 */
async function designatedSecretOf(
  tx: FinanceTx,
  companyId: string,
  secretId: string | null,
): Promise<{ latestVersion: number; status: string; deletedAt: Date | null } | null> {
  if (!secretId) return null;
  const [row] = await tx
    .select({ latestVersion: companySecrets.latestVersion, status: companySecrets.status, deletedAt: companySecrets.deletedAt })
    .from(companySecrets)
    .where(and(eq(companySecrets.companyId, companyId), eq(companySecrets.id, secretId)))
    .for("share");
  return row ?? null;
}

/**
 * A small read with the saved key (§8.8.7, `readAdaptyDayTotals`): resolve it with the owner as the reader (the vault
 * records the read), read yesterday's three revenue figures, map any failure to `{ ok: false, code, message }`. The value
 * stays in a local variable and never reaches a log, a response or an activity row.
 */
async function runTestRead(
  db: Db,
  source: BusinessDataSourceRow,
  input: { userId: string; timeZone: string; now: Date; fetcher?: BusinessPullFetcher; spacer?: AdaptyRequestSpacer },
): Promise<BusinessSourceTestResult> {
  const key = await resolveBusinessSourceKey(db, source, { actorType: "user", userId: input.userId });
  if (!key.ok) return { ok: false, code: key.code, message: BUSINESS_SOURCE_ERROR_MESSAGES[key.code] };
  if (source.service === "appsflyer") return runAppsflyerTestRead(source, key.value, input);
  if (source.service === "admob") return runAdmobTestRead(source, key.value, input);
  if (source.service === "digitalocean") return runDigitaloceanTestRead(source, key.value, input);
  try {
    const totals = await readAdaptyDayTotals({
      apiKey: key.value,
      timeZone: input.timeZone,
      day: asOfDay(input.now, input.timeZone),
      fieldMapping: source.fieldMapping,
      fetcher: input.fetcher,
      spacer: input.spacer,
    });
    return {
      ok: true,
      day: totals.day,
      customersPaidCents: totals.customersPaidCents,
      proceedsCents: totals.proceedsCents,
      netCents: totals.netCents,
    };
  } catch (error) {
    if (error instanceof BusinessPullError) return { ok: false, code: error.failure.code, message: error.failure.message };
    const failure = businessPullFailure("provider_unavailable");
    logger.warn({ sourceId: source.id, code: failure.code, err: error instanceof Error ? error.name : "unknown" }, "Finance source test hit an unexpected error");
    return { ok: false, code: failure.code, message: failure.message };
  }
}

/**
 * Fork (finance) AppsFlyer (doc §8.9): "Dene" is the first real contact with AppsFlyer. It reads the account's app list
 * (the typed id must be in it, else `app_not_found`) and yesterday's UTC report (one day: the per-minute bucket, so the
 * pull's daily quota stays untouched), and answers the app's name and currency with the day's counts and cost. An answer
 * of an unexpected shape names only the CSV header or app-list field names it saw (`seen`), never a value or a URL; the
 * server log carries the source id and the code only.
 */
async function runAppsflyerTestRead(
  source: BusinessDataSourceRow,
  apiKey: string,
  input: { now: Date; fetcher?: BusinessPullFetcher },
): Promise<BusinessSourceTestResult> {
  try {
    if (!source.providerAppId) throw new BusinessPullError(businessPullFailure("bad_request"));
    const read = await readAppsflyerTest({
      apiKey,
      appId: source.providerAppId,
      day: asOfDay(input.now, BUSINESS_APPSFLYER_REPORT_TIME_ZONE),
      fetcher: input.fetcher,
      now: () => input.now,
      sourceId: source.id,
    });
    return {
      ok: true,
      kind: "attribution",
      day: read.day,
      appId: read.app.id,
      appName: read.app.name ? cleanBusinessSourceName(read.app.name) || null : null,
      currency: read.app.currency,
      installs: read.installs,
      clicks: read.clicks,
      impressions: read.impressions,
      costCents: read.costCents,
    };
  } catch (error) {
    if (error instanceof AppsflyerShapeError) {
      logger.warn({ sourceId: source.id, code: error.failure.code, part: error.seen.part }, "AppsFlyer test read had an unexpected shape");
      return { ok: false, code: error.failure.code, message: error.failure.message, seen: error.seen };
    }
    if (error instanceof BusinessPullError) return { ok: false, code: error.failure.code, message: error.failure.message };
    // Codes only (never the token, the redirect URL or a figure): the safe-code rule of `db-errors.ts`.
    const failure = businessPullFailure("provider_unavailable");
    logger.warn({ sourceId: source.id, code: failure.code, ...safeErrorCodes(error) }, "AppsFlyer test read hit an unexpected error");
    return { ok: false, code: failure.code, message: failure.message };
  }
}

/**
 * The app an AppsFlyer "Dene" read, kept on the source for its card (`scope_proof`, a check's normalized result like a
 * device's; no value of the token, no figure): the app's name and currency and when they were read.
 */
function appsflyerProofOf(result: BusinessSourceTestResult, now: Date): Record<string, unknown> | null {
  if (!result.ok || result.kind !== "attribution") return null;
  return { kind: "appsflyer_app", appName: result.appName, currency: result.currency, checkedAt: now.toISOString() };
}

/**
 * `POST /sources/:id/test` ("Dene") for a source from `loadTestableSource`, after the route's rate limit. A passing
 * test stores `last_test_ok_at` and the vault version it read, `last_test_secret_version` (activation needs both,
 * `businessSourceTestHolds`), unless the key changed while the read ran: the source must still name the same secret,
 * and that secret must be at the version it had before the read (versions only grow, so the read used that version).
 * On a source in `error` a pass also reconnects it and pulls at once (§8.6: notified before the write). Every attempt
 * writes `business_finance.source_tested { sourceId, ok, code }`.
 */
export async function testBusinessSource(
  db: Db,
  input: {
    companyId: string;
    source: BusinessDataSourceRow;
    userId: string;
    settings: SettingsZone;
    now: Date;
    fetcher?: BusinessPullFetcher;
    spacer?: AdaptyRequestSpacer;
  },
): Promise<{ result: BusinessSourceTestResult; row: BusinessDataSourceRow }> {
  const { companyId, source, userId, now } = input;
  const timeZone = financeTimeZone(input.settings);
  const versionBefore = await secretVersionOf(db, companyId, source.secretId);
  const result = await runTestRead(db, source, { userId, timeZone, now, fetcher: input.fetcher, spacer: input.spacer });
  const publications: ActivityPublication[] = [];
  const row = await db.transaction(async (tx) => {
    const locked = await loadBusinessSource(tx, companyId, source.id, { forUpdate: true });
    let current = locked;
    // The version the read used, or null when the key changed while it ran (another secret, or a newer version). Fork
    // (finance) DigitalOcean: or when the project names changed meanwhile (the read checked the old ones).
    const sameNames = JSON.stringify(locked.providerProjectNames ?? null) === JSON.stringify(source.providerProjectNames ?? null);
    const testedVersion = versionBefore !== null
      && sameNames
      && locked.secretId !== null
      && locked.secretId === source.secretId
      && (await secretVersionOf(tx, companyId, locked.secretId)) === versionBefore
      ? versionBefore
      : null;
    // AppsFlyer (doc §8.9): the app the test read shows on the card, whatever happened to the key meanwhile; AdMob and
    // DigitalOcean (doc §8.10, §8.11) the same way (the app, or the last invoiced month and whether the preview reads).
    const proof = appsflyerProofOf(result, now) ?? serverSourceProofOf(result, now);
    if (proof && !(result.ok && testedVersion !== null)) {
      current = await updateSource(tx, companyId, source.id, { scopeProof: proof, updatedAt: now });
    }
    if (result.ok && testedVersion !== null) {
      const reconnect = locked.connectionStatus === "error";
      if (reconnect) await notifyBusinessPullSchedule(tx);
      current = await updateSource(tx, companyId, source.id, {
        ...(proof ? { scopeProof: proof } : {}),
        lastTestOkAt: now,
        lastTestSecretVersion: testedVersion,
        ...(reconnect
          ? { connectionStatus: "connected", connectedAt: now, nextPullAt: now, failureCount: 0, statusCode: null, lastError: null }
          : {}),
        updatedAt: now,
      });
    }
    await logSourceActivity(tx, publications, {
      companyId,
      userId,
      sourceId: source.id,
      action: "business_finance.source_tested",
      details: { ok: result.ok, code: result.ok ? null : result.code },
    });
    return current;
  });
  publishAll(publications);
  return { result, row };
}

// ---------------------------------------------------------------------------
// "Geçmişi doldur" (§7.3 step 5) and "Şimdi çek"
// ---------------------------------------------------------------------------

/**
 * The first day a history range asks for (§7.3 step 5): the first day of the month of yesterday (`month`), of the
 * month five months back (`6m`, the suggestion) or of the month eleven months back (`12m`, within the 400-day limit).
 */
export function backfillFromChoice(choice: BusinessBackfillChoice, asOf: BusinessDay): BusinessDay {
  const monthsBack = choice === "month" ? 0 : choice === "6m" ? 5 : 11;
  return businessMonthFirstDay(businessAddMonths(businessMonthOfDay(asOf), -monthsBack));
}

/**
 * 409 `binding_missing` (review 1a decision 7): the source's own binding to its key is gone. The code is the source
 * error code the pull and "Dene" give for the same problem (`BUSINESS_SOURCE_ERROR_CODES`), so the screen shows its
 * existing text; the key is saved again on the key step.
 */
function bindingMissing(): HttpError {
  return new HttpError(409, "Anahtar bu kaynağa bağlı değil; anahtarı yeniden kaydedin", { code: "binding_missing" });
}

/**
 * `POST /sources/:id/activate { backfill }`, refusals in this order, all before the pull queue hears of anything:
 * - 409 `secret_missing` when the designated secret is no longer usable (decision D5): its row is gone or deleted
 *   (`details.reason: "missing"`), or it was archived or disabled on the vault page after its test (`reason:
 *   "inactive"`); the owner enters or picks a key again. A source with no key at all falls through to the last rule.
 * - 409 `business_finance_secret_shared` when the key is bound anywhere but this source (an agent's configuration, for
 *   example, after the test), and 409 `binding_missing` when the source's own binding is gone (decision 7): both read
 *   from the vault's binding rows, never the value; the pull would refuse either key.
 * - 409 `source_not_tested` unless "Dene" passed on the key's current version (`businessSourceTestHolds`:
 *   `last_test_ok_at` set and `last_test_secret_version` equal to the designated secret's latest version, read under the
 *   source lock; `connect` clears the stored test, and a key rotated on the vault page after its test needs a new one).
 * The source becomes `connected` with `next_pull_at = now` and the chosen `backfill_from`; the backfill cursor is kept,
 * so days already pulled are not pulled again (the regular window and a re-read cover re-reads). Notified before the
 * write.
 */
export async function activateBusinessSource(
  db: Db,
  input: { companyId: string; sourceId: string; userId: string; settings: SettingsZone; backfill: BusinessBackfillChoice; now: Date },
): Promise<BusinessDataSourceRow> {
  const { companyId, sourceId, userId, now } = input;
  const publications: ActivityPublication[] = [];
  const row = await db.transaction(async (tx) => {
    const source = await loadBusinessSource(tx, companyId, sourceId, { forUpdate: true });
    assertServerPull(source);
    // AppsFlyer (doc §8.9): its days are UTC days, so the range starts from the pull's own yesterday; AdMob's are Los
    // Angeles days and DigitalOcean's UTC months (`BUSINESS_SOURCE_REPORT_TIME_ZONES`, doc §8.10, §8.11).
    const zone = businessSourceReportTimeZone(source.service as BusinessSourceService) ?? financeTimeZone(input.settings);
    const backfillFrom = backfillFromChoice(input.backfill, asOfDay(now, zone));
    const secret = await designatedSecretOf(tx, companyId, source.secretId);
    if (source.secretId !== null && (!secret || secret.status === "deleted" || secret.deletedAt !== null)) {
      throw financeError("secret_missing", "Kaynağın anahtarı kasada bulunamadı; anahtarı yeniden girin ya da kasadan bir kayıt seçin", {
        reason: "missing",
      });
    }
    if (secret && secret.status !== "active") {
      throw financeError(
        "secret_missing",
        "Kaynağın anahtarı kasada artık etkin değil (arşivlendi ya da kapatıldı); anahtarı yeniden girin ya da kasadan etkin bir kayıt seçin",
        { reason: "inactive" },
      );
    }
    const bindingProblem = secret && source.secretId
      ? await designatedSecretBindingProblem(tx, { companyId, sourceId, secretId: source.secretId, service: source.service })
      : null;
    if (bindingProblem === "secret_shared") {
      throw financeError(
        "business_finance_secret_shared",
        "Bu anahtar bir ajana ya da başka bir yere de bağlı. Finans için ayrı bir anahtar girin.",
      );
    }
    if (bindingProblem === "binding_missing") throw bindingMissing();
    if (!businessSourceTestHolds(source, secret?.latestVersion ?? null)) {
      throw financeError(
        "source_not_tested",
        "Önce anahtarı “Dene” ile deneyin; anahtarın şu anki sürümüyle başarılı bir deneme gerekir (kaydedilen ya da Kasa'da değiştirilen anahtar yeniden denenir)",
      );
    }
    // Fork (finance) AdMob and DigitalOcean (design note §2.4): one record per money. Manual rows of the money the source
    // will own from `backfillFrom` are listed; the screen voids them and activates again. Nothing is written meanwhile.
    const overlap = await loadBusinessManualOverlap(tx, source, backfillFrom);
    if (overlap) {
      throw financeError(
        "manual_overlap",
        "Bu kaynağın getireceği para için elle girilmiş kayıtlar var; önce onları iptal edin, sonra yeniden bağlayın",
        { ...overlap },
      );
    }
    await notifyBusinessPullSchedule(tx);
    const updated = await updateSource(tx, companyId, sourceId, {
      connectionStatus: "connected",
      ...(source.connectionStatus !== "connected" ? { connectedAt: now } : {}),
      nextPullAt: now,
      backfillFrom,
      failureCount: 0,
      statusCode: null,
      lastError: null,
      updatedAt: now,
    });
    await logSourceActivity(tx, publications, {
      companyId,
      userId,
      sourceId,
      action: "business_finance.source_activated",
      details: { backfillFrom },
    });
    return updated;
  });
  publishAll(publications);
  return row;
}

/**
 * `POST /sources/:id/pull-now`: a connected server-pull source pulls at once (`next_pull_at = now`, notified first).
 * 409 `source_not_connected` for any other stored state (a source in error is retried with "Dene"), 409
 * `source_pull_running` while a pull holds the lease, so the pull's own write cannot overwrite this one.
 */
export async function requestBusinessSourcePull(
  db: Db,
  input: { companyId: string; sourceId: string; userId: string; now: Date },
): Promise<BusinessDataSourceRow> {
  const { companyId, sourceId, userId, now } = input;
  const publications: ActivityPublication[] = [];
  const row = await db.transaction(async (tx) => {
    const source = await loadBusinessSource(tx, companyId, sourceId, { forUpdate: true });
    assertServerPull(source);
    if (source.connectionStatus !== "connected") throw financeError("source_not_connected", "Kaynak bağlı değil");
    if (pullRunning(source, now)) throw financeError("source_pull_running", "Bu kaynak şu anda çekiliyor; bitince yeniden deneyin");
    await notifyBusinessPullSchedule(tx);
    const updated = await updateSource(tx, companyId, sourceId, { nextPullAt: now, updatedAt: now });
    await logSourceActivity(tx, publications, { companyId, userId, sourceId, action: "business_finance.source_pull_requested", details: {} });
    return updated;
  });
  publishAll(publications);
  return row;
}

// ---------------------------------------------------------------------------
// "Şu günden yeniden çek" (owner decision of 2026-11-28)
// ---------------------------------------------------------------------------

/**
 * `POST /sources/:id/resend { from }`: server-pull sources that are connected or in error (409 `source_not_connected`
 * otherwise) and device sources (409 `source_wrong_mode` for manual and internal ones). `from` must lie in
 * `businessResendRange` (not after yesterday in the finance time zone; at most 400 days back for a server pull, 88 for
 * a device, whose provider keeps 88 days): 400 otherwise. `resend_from` keeps the earlier of a waiting day and the new
 * one. A server pull also pulls at once (`next_pull_at = now`, notified first); its pulls re-read from that day
 * oldest first and move the day forward as they go (`nextResendFrom`). A device reads it as `resumeFromDay`.
 *
 * Review 2, decision D: a server pull re-reads the returns data from that day as well (the cohorts of the install days
 * from 60 days before it, the funnel and screen revenue from it), so a provider's recalculation (for example Apple's
 * Small Business Program entered in Adapty) reaches Getiri and the campaign money. The activity row is the durable
 * request the returns plan reads: `{ sourceId, from, requestedAt }` (`requestedAt` is this write's application clock,
 * which the pull's row writes use too; an id, a day and an instant only, H11).
 */
export async function requestBusinessSourceResend(
  db: Db,
  input: { companyId: string; sourceId: string; userId: string; settings: SettingsZone; from: BusinessDay; now: Date },
): Promise<BusinessDataSourceRow> {
  const { companyId, sourceId, userId, from, now } = input;
  const asOf = asOfDay(now, financeTimeZone(input.settings));
  const publications: ActivityPublication[] = [];
  const row = await db.transaction(async (tx) => {
    const source = await loadBusinessSource(tx, companyId, sourceId, { forUpdate: true });
    if (source.mode !== "server_pull" && source.mode !== "device_push") {
      wrongMode(source, "Yeniden çekme yalnız Paperclip'in çektiği ya da cihazdan gelen kaynaklarda var");
    }
    const serverPull = source.mode === "server_pull";
    if (serverPull && source.connectionStatus !== "connected" && source.connectionStatus !== "error") {
      throw financeError("source_not_connected", "Kaynak bağlı değil; önce anahtarı girip etkinleştirin");
    }
    const range = businessResendRange(source.mode, asOf);
    if (from > range.max || from < range.min) {
      throw new HttpError(400, `Gün ${range.min} ile ${range.max} arasında olmalı`, { field: "from", min: range.min, max: range.max });
    }
    const resendFrom = source.resendFrom !== null && source.resendFrom < from ? source.resendFrom : from;
    if (serverPull) await notifyBusinessPullSchedule(tx);
    const updated = await updateSource(tx, companyId, sourceId, {
      resendFrom,
      ...(serverPull ? { nextPullAt: now } : {}),
      updatedAt: now,
    });
    await logSourceActivity(tx, publications, {
      companyId,
      userId,
      sourceId,
      action: "business_finance.resend_requested",
      details: { from, requestedAt: now.toISOString() },
    });
    return updated;
  });
  publishAll(publications);
  return row;
}

// ---------------------------------------------------------------------------
// "Kaynağı kaldır" (fork, owner 2026-12-03)
// ---------------------------------------------------------------------------

/**
 * `POST /sources/:id/archive` (owner 2026-12-03: "VPN Platform'un reklamlaması yok … O reklamlanmıyor"): removes a
 * source the owner does not need from Kaynaklar. Only a source that takes no data now:
 * - device push: `not_connected` or `setting_up`; every pending or active key is revoked (`source_archived`) and an
 *   open setup is cancelled with its open tasks, as "Bağlantıyı kes" does;
 * - server pull: `not_connected` with no key bound (disconnect first);
 * - a connected or failing source answers 409 `source_already_connected` ("Önce bağlantıyı kes"); manual and
 *   Paperclip-internal sources answer 409 `source_wrong_mode`.
 * The row stays with `archived_at`: archived sources accept nothing and are hidden (§6.2.4), the ledger keeps what
 * the source booked, and its key is never reused. A new source for the same service and product can be added later.
 * Activity `business_finance.source_archived { sourceId, service, keysRevoked, setupCancelled }`.
 */
export async function archiveBusinessSource(
  db: Db,
  input: { companyId: string; sourceId: string; userId: string; now: Date },
): Promise<BusinessDataSourceRow> {
  const { companyId, sourceId, userId, now } = input;
  const peek = await loadBusinessSource(db, companyId, sourceId);
  if (peek.mode !== "server_pull" && peek.mode !== "device_push") {
    wrongMode(peek, "El ile girilen ve Paperclip içi kaynaklar kaldırılamaz");
  }
  const publications: ActivityPublication[] = [];
  const postCommitActions: IssuePostCommitAction[] = [];
  const row = await db.transaction(async (tx) => {
    const source = await loadBusinessSource(tx, companyId, sourceId, { forUpdate: true });
    const takesData = source.mode === "device_push"
      ? source.connectionStatus !== "not_connected" && source.connectionStatus !== "setting_up"
      : source.connectionStatus !== "not_connected" || source.secretId !== null;
    if (takesData) {
      throw financeError("source_already_connected", "Bağlı bir kaynak kaldırılamaz; önce bağlantıyı kes", {
        connectionStatus: source.connectionStatus,
      });
    }
    let keysRevoked = 0;
    let setupCancelled = false;
    if (source.mode === "device_push") {
      ({ keysRevoked, setupCancelled } = await disconnectDevicePushSource(tx, {
        companyId,
        sourceId,
        reason: "source_archived",
        actor: { actorType: "user", actorId: userId },
        now,
        publications,
        postCommitActions,
      }));
    }
    const updated = await updateSource(tx, companyId, sourceId, {
      archivedAt: now,
      nextPullAt: null,
      updatedAt: now,
    });
    await logSourceActivity(tx, publications, {
      companyId,
      userId,
      sourceId,
      action: "business_finance.source_archived",
      details: { service: source.service, keysRevoked, setupCancelled },
    });
    return updated;
  });
  publishAll(publications);
  await executeIssuePostCommitActions(db, postCommitActions);
  return row;
}

// ---------------------------------------------------------------------------
// "Bağlantıyı kes" (§7.3, §7.5)
// ---------------------------------------------------------------------------

/**
 * `POST /sources/:id/disconnect`:
 * - server pull, inside the secret lock and one transaction: notify the queue, remove the binding (reads fail at once),
 *   archive a key Finance created and leave a selected one alone, then `not_connected` with the key fields, the stored
 *   test, the lease, the retry state and the schedule cleared and `disconnected_at = now` (the backfill and re-read
 *   progress stay for a later reconnect). A pull already running finishes its calls and drops its result (lease check).
 * - device push: `disconnectDevicePushSource` revokes every key (`disconnected`, or `leak_suspected`), cancels the open
 *   setup and its tasks and sets `not_connected`.
 * Manual and internal sources: 409 `source_wrong_mode`. Activity
 * `business_finance.source_disconnected { sourceId, secretArchived, keysRevoked, setupCancelled }`.
 */
export async function disconnectBusinessSource(
  db: Db,
  input: { companyId: string; sourceId: string; userId: string; reason?: "leak_suspected"; settings: SettingsZone; now: Date },
): Promise<BusinessDataSourceRow> {
  const { companyId, sourceId, userId, now } = input;
  // The mode of a source never changes (its service fixes it), so it decides the path before any lock.
  const peek = await loadBusinessSource(db, companyId, sourceId);
  if (peek.mode !== "server_pull" && peek.mode !== "device_push") {
    wrongMode(peek, "El ile girilen ve Paperclip içi kaynaklar bağlantısı kesilemez");
  }
  const publications: ActivityPublication[] = [];
  if (peek.mode === "server_pull") {
    const day = localDay(now, financeTimeZone(input.settings));
    const row = await withAccountHomeSecretMutationLock(undefined, companyId, () =>
      db.transaction(async (tx) => {
        const source = await loadBusinessSource(tx, companyId, sourceId, { forUpdate: true });
        await notifyBusinessPullSchedule(tx);
        const { secretArchived } = await releaseBusinessSourceKey(tx, { companyId, source, day });
        const updated = await updateSource(tx, companyId, sourceId, {
          connectionStatus: "not_connected",
          secretId: null,
          secretOrigin: null,
          lastTestOkAt: null,
          lastTestSecretVersion: null,
          expiresAt: null,
          nextPullAt: null,
          leaseToken: null,
          leaseExpiresAt: null,
          failureCount: 0,
          statusCode: null,
          lastError: null,
          disconnectedAt: now,
          updatedAt: now,
        });
        await logSourceActivity(tx, publications, {
          companyId,
          userId,
          sourceId,
          action: "business_finance.source_disconnected",
          details: { secretArchived, keysRevoked: 0, setupCancelled: false },
        });
        return updated;
      }),
    );
    publishAll(publications);
    return row;
  }
  // The cancelled setup tasks' issue post-commit work runs only after this transaction commits.
  const postCommitActions: IssuePostCommitAction[] = [];
  const row = await db.transaction(async (tx) => {
    const { keysRevoked, setupCancelled } = await disconnectDevicePushSource(tx, {
      companyId,
      sourceId,
      reason: input.reason === "leak_suspected" ? "leak_suspected" : "disconnected",
      actor: { actorType: "user", actorId: userId },
      now,
      publications,
      postCommitActions,
    });
    await logSourceActivity(tx, publications, {
      companyId,
      userId,
      sourceId,
      action: "business_finance.source_disconnected",
      details: { secretArchived: false, keysRevoked, setupCancelled },
    });
    return loadBusinessSource(tx, companyId, sourceId);
  });
  publishAll(publications);
  await executeIssuePostCommitActions(db, postCommitActions);
  return row;
}
