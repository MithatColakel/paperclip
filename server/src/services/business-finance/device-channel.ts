/**
 * Fork (finance): what a device key may do once `device-auth.ts` accepted its signed request
 * (doc/business-finance.md §9.5–§9.8): the scope check, the activation and the re-check, the key rotation, the status
 * read and the batch. The key reads nothing but its own source's schedule and resume day; batches go through the one
 * batch writer (`ingest.ts`).
 *
 * Activity rows use `actorType: "system"`, `actorId: "business-finance-device"` and carry the source id, the key
 * fingerprint, codes and counts, never values or bodies (H11). Lock order: source row, then setup and key rows.
 */
import { and, eq, inArray, ne, notInArray } from "drizzle-orm";
import { businessDataSources, businessDeviceSetups, businessSourceKeys, type Db } from "@paperclipai/db";
import {
  BUSINESS_DEVICE_ALLOWED_ROLES,
  BUSINESS_DEVICE_BACKFILL_DAYS,
  BUSINESS_DEVICE_SCHEDULE_UTC,
  BUSINESS_DEVICE_SETUP_OPEN_STATES,
  BUSINESS_INGEST_LIMITS,
  BUSINESS_RESEND_DAYS,
  addDays,
  businessDeviceRotateSchema,
  type BusinessDay,
  type BusinessDeviceCheckBody,
  type BusinessDeviceCheckCode,
  type BusinessDeviceCheckResponse,
  type BusinessDeviceIngestBody,
  type BusinessDeviceIngestResponse,
  type BusinessDeviceRotateResponse,
  type BusinessDeviceStatusResponse,
  type BusinessFinanceErrorCode,
  type BusinessSourceConnectionState,
  type BusinessSourceErrorCode,
  type BusinessSourceKeyState,
} from "@paperclipai/shared";
import { isUniqueViolation } from "../../db-errors.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError } from "./access.js";
import type { BusinessDeviceAuthResult } from "./device-auth.js";
import { parseBusinessDevicePublicKey } from "./device-auth.js";
import { businessDeviceSecretProblem } from "./device-report.js";
import { businessDeviceHistoryFloor, businessDeviceReportTimeZone } from "./device-history.js";
import { BUSINESS_DEVICE_CHECK_STATES, deviceSetupExpired, settleExpiredDeviceSetups } from "./device-setup.js";
import { businessIngestErrorCode, deviceIngestBatch, ingestBusinessBatch, lockBusinessSourceForIngest } from "./ingest.js";
import { validateDeviceKeywordRows, writeDeviceKeywordRows } from "./ingest-keywords.js";
import { BUSINESS_SOURCE_ERROR_MESSAGES } from "./pull-schedule.js";
import type { FinanceTx } from "./sources.js";

const DEVICE_ACTOR = { actorType: "system" as const, actorId: "business-finance-device" };

/** The normalized check kept on the setup (`last_check`) and, on a pass, on the source (`scope_proof`), §9.5. */
export interface BusinessDeviceCheckRecord {
  at: string;
  passed: boolean;
  code: BusinessDeviceCheckCode | null;
  roles: string[];
  accountCount: number;
  readOk: boolean;
  campaignsSeen: number;
  currency: string | null;
  timeZone: string | null;
  credentialExpiresAt: string | null;
  kit: { name: string; version: string };
}

/**
 * §9.5 rule for a service, codes in this order: `read_failed` (the read did not work; looked at first, so a failed
 * read's other fields never matter), then `scope_too_broad` when the account list carried no role at all. Null is a
 * pass. Owner 2026-12-02 ("Write ve read yetkisi olabilir … sadece müdahale için onay alması zorunlu"): any role, read
 * or write, and any number of ad accounts pass; the kit reads the one ad account chosen at configure and only reads.
 * `account_count` is no longer produced (the source's `expected_account_count` stays for growth-pull 1.1.0, which
 * needs 1 in the setup answer). A service the device channel does not know never passes.
 */
export function evaluateBusinessDeviceCheck(
  input: { service: string },
  scope: BusinessDeviceCheckBody["scope"],
): BusinessDeviceCheckCode | null {
  if (!scope.readOk) return "read_failed";
  if (!Object.hasOwn(BUSINESS_DEVICE_ALLOWED_ROLES, input.service)) return "scope_too_broad";
  if ((scope.roles ?? []).length === 0) return "scope_too_broad";
  return null;
}

/** The check as it is stored: a failed read's missing values read as 0, `[]` and null. */
function businessDeviceCheckRecord(body: BusinessDeviceCheckBody, code: BusinessDeviceCheckCode | null, now: Date): BusinessDeviceCheckRecord {
  return {
    at: now.toISOString(),
    passed: code === null,
    code,
    roles: [...(body.scope.roles ?? [])],
    accountCount: body.scope.accountCount ?? 0,
    readOk: body.scope.readOk,
    campaignsSeen: body.scope.campaignsSeen ?? 0,
    currency: body.scope.currency ?? null,
    timeZone: body.scope.timeZone ?? null,
    credentialExpiresAt: body.credentialExpiresAt ?? null,
    kit: { name: body.kit.name, version: body.kit.version },
  };
}

/**
 * §9.8 `resumeFromDay`: the earlier of `resend_from` and `last_data_day + 1` when both exist (so an outage's missing
 * days are not skipped by a later re-read day), else the one that exists, else `yesterday − 87`; never before
 * `yesterday − 87` (`businessDeviceHistoryFloor`). Days are those of the report (`provider_time_zone`, locked by the
 * first batch; "UTC" before it).
 */
export function businessDeviceResumeFromDay(
  source: { resendFrom: BusinessDay | null; lastDataDay: BusinessDay | null; providerTimeZone: string | null },
  now: Date,
): BusinessDay {
  const floor = businessDeviceHistoryFloor(source.providerTimeZone, now);
  const afterLast = source.lastDataDay ? addDays(source.lastDataDay, 1) : null;
  let resume: BusinessDay | null = source.resendFrom;
  if (afterLast !== null && (resume === null || afterLast < resume)) resume = afterLast;
  return resume === null || resume < floor ? floor : resume;
}

async function lockDeviceSource(tx: FinanceTx, companyId: string, sourceId: string) {
  const [source] = await tx
    .select()
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, sourceId)))
    .for("update");
  if (!source || source.archivedAt || source.mode !== "device_push") {
    throw financeError("source_not_accepting", "This source does not accept device data");
  }
  return source;
}

async function lockKey(tx: FinanceTx, companyId: string, keyId: string) {
  const [key] = await tx
    .select()
    .from(businessSourceKeys)
    .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.id, keyId)))
    .for("update");
  return key ?? null;
}

// ---------------------------------------------------------------------------
// §9.5 Check
// ---------------------------------------------------------------------------

/**
 * `POST /device/check` (§9.5, §9.12). The key must be its setup's key (`device_key_id`; a key made by rotation took
 * the setup over, §9.7) and the setup `keys_reported`, `provider_done`, `check_failed`, `active` or `connected` and not
 * expired (`active` and `connected` never expire), else 409 `device_setup_closed`. `keys_reported` lets the owner run
 * `configure` before "Yaptım" and covers the reuse path; `active` and `connected` let a working source be checked again
 * at any time ("Tekrar kontrol et"). It works while the module is off (`device-auth.ts` step 11), so a setup started
 * during Kurulum activates; the batches wait until the module is on.
 *
 * Pass, one transaction: on an activation (the key was pending) every other active key of the source is revoked
 * (`superseded`), and so is a pending key a failed re-check left on a closed setup; the pending key of another open
 * setup (a re-setup in progress) stays. The key becomes `active`, the setup `active` (a `connected` setup stays
 * `connected`) and the source `connected` (`connected_at` on a move to connected, `status_code` and `last_error`
 * cleared, the setup's agent, environment and device copied); every pass refreshes `scope_proof` and `expires_at =
 * credentialExpiresAt`. A re-check of an active key leaves a source that is in `error` (a refused batch) as it is.
 *
 * Fail: the setup keeps the check as its last check; a setup that never activated becomes `check_failed`, an activated
 * one keeps its status. On a key that is already active, `read_failed` is a warning only: the key stays active and a
 * connected source stays connected with `status_code = read_failed`. `account_count` and `scope_too_broad` stop it: the
 * key goes back to `pending` (the kit's next status read gets 403 `device_key_pending`) and the source to `setting_up`
 * with the code, until a check passes. Every answer carries the key's state after the check (`keyState`).
 *
 * Activity: `business_finance.device_checked` (with `keyState`), plus `.device_key_activated` on an activation and
 * `.device_key_suspended` when a failed check puts an active key back to pending.
 */
export async function evaluateDeviceCheck(
  db: Db,
  input: { auth: BusinessDeviceAuthResult; body: BusinessDeviceCheckBody; now: Date },
): Promise<BusinessDeviceCheckResponse> {
  const { auth, body, now } = input;
  const companyId = auth.companyId;
  const setupId = auth.key.setupId;
  if (!setupId) throw financeError("device_setup_closed", "This key has no setup to check");
  await settleExpiredDeviceSetups(db, { companyId, setupId, now });
  const publications: ActivityPublication[] = [];
  const response = await db.transaction(async (tx): Promise<BusinessDeviceCheckResponse> => {
    const source = await lockDeviceSource(tx, companyId, auth.key.sourceId);
    const [setup] = await tx
      .select()
      .from(businessDeviceSetups)
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId), eq(businessDeviceSetups.sourceId, source.id)))
      .for("update");
    if (
      !setup
      || setup.deviceKeyId !== auth.key.id
      || !(BUSINESS_DEVICE_CHECK_STATES as readonly string[]).includes(setup.status)
      || deviceSetupExpired(setup, now)
    ) {
      throw financeError("device_setup_closed", "The setup of this key is closed or expired");
    }
    const key = await lockKey(tx, companyId, auth.key.id);
    if (!key || key.state === "revoked") throw financeError("device_key_revoked", "This device key was revoked");

    const code = evaluateBusinessDeviceCheck({ service: source.service }, body.scope);
    const record = businessDeviceCheckRecord(body, code, now);
    const wasActive = key.state === "active";
    const setupActivated = setup.status === "active" || setup.status === "connected";
    // §9.5 (board decision, 2026-11-28): only a read that failed leaves an activated key working.
    const suspend = code !== null && code !== "read_failed" && wasActive;
    const keyState: "active" | "pending" = code === null || (wasActive && !suspend) ? "active" : "pending";
    const sourceWhere = and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, source.id));
    const checked = {
      sourceId: source.id,
      setupId,
      keyFingerprint: key.fingerprint,
      passed: code === null,
      code,
      keyState,
      roles: record.roles,
      accountCount: record.accountCount,
      campaignsSeen: record.campaignsSeen,
    };

    if (code !== null) {
      await tx
        .update(businessDeviceSetups)
        .set({
          ...(setupActivated ? {} : { status: "check_failed" }),
          lastCheck: { ...record },
          lastCheckCode: code,
          lastCheckAt: now,
          updatedAt: now,
        })
        .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)));
      const problem = { statusCode: code, lastError: BUSINESS_SOURCE_ERROR_MESSAGES[code], updatedAt: now };
      if (suspend) {
        await tx
          .update(businessSourceKeys)
          .set({ state: "pending", activatedAt: null })
          .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.id, key.id)));
        await tx.update(businessDataSources).set({ connectionStatus: "setting_up", ...problem }).where(sourceWhere);
      } else if (wasActive ? source.connectionStatus === "connected" : setupActivated && source.connectionStatus === "setting_up") {
        // A warning on a working source (read_failed), or the latest code of a key a failed re-check had stopped.
        await tx.update(businessDataSources).set(problem).where(sourceWhere);
      }
      await logActivity(tx as unknown as Db, {
        companyId, ...DEVICE_ACTOR, action: "business_finance.device_checked", entityType: "business_data_source", entityId: source.id, details: checked,
      }, publications);
      if (suspend) {
        await logActivity(tx as unknown as Db, {
          companyId,
          ...DEVICE_ACTOR,
          action: "business_finance.device_key_suspended",
          entityType: "business_data_source",
          entityId: source.id,
          details: { sourceId: source.id, setupId, keyFingerprint: key.fingerprint, code },
        }, publications);
      }
      return { activated: false, code, keyState };
    }

    if (!wasActive) {
      // The previous active key keeps pushing until this one passes; only now is it superseded (§7.4.4). A pending key
      // that a failed re-check left on a closed setup goes too; the pending key of another open setup stays.
      const otherOpen = await tx
        .select({ keyId: businessDeviceSetups.deviceKeyId })
        .from(businessDeviceSetups)
        .where(and(
          eq(businessDeviceSetups.companyId, companyId),
          eq(businessDeviceSetups.sourceId, source.id),
          ne(businessDeviceSetups.id, setupId),
          inArray(businessDeviceSetups.status, [...BUSINESS_DEVICE_SETUP_OPEN_STATES]),
        ));
      const keep = otherOpen.map((row) => row.keyId).filter((id): id is string => Boolean(id));
      await tx
        .update(businessSourceKeys)
        .set({ state: "revoked", revokedAt: now, revokedReason: "superseded" })
        .where(and(
          eq(businessSourceKeys.companyId, companyId),
          eq(businessSourceKeys.sourceId, source.id),
          ne(businessSourceKeys.id, key.id),
          inArray(businessSourceKeys.state, ["active", "pending"]),
          ...(keep.length > 0 ? [notInArray(businessSourceKeys.id, keep)] : []),
        ));
      await tx
        .update(businessSourceKeys)
        .set({ state: "active", activatedAt: now })
        .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.id, key.id)));
    }
    await tx
      .update(businessDeviceSetups)
      .set({
        status: setup.status === "connected" ? "connected" : "active",
        activatedAt: setup.activatedAt ?? now,
        lastCheck: { ...record },
        lastCheckCode: null,
        lastCheckAt: now,
        updatedAt: now,
      })
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)));
    // A re-check proves the key, not the data: a source in `error` keeps the refused batch's code.
    const keepError = wasActive && source.connectionStatus === "error";
    await tx
      .update(businessDataSources)
      .set({
        ...(keepError ? {} : { connectionStatus: "connected", statusCode: null, lastError: null }),
        ...(keepError || source.connectionStatus === "connected" ? {} : { connectedAt: now }),
        scopeProof: { ...record, checkedAt: record.at },
        expiresAt: body.credentialExpiresAt ? new Date(body.credentialExpiresAt) : null,
        deviceAgentId: setup.agentId,
        environmentId: setup.environmentId,
        deviceId: setup.deviceId,
        updatedAt: now,
      })
      .where(sourceWhere);
    await logActivity(tx as unknown as Db, {
      companyId, ...DEVICE_ACTOR, action: "business_finance.device_checked", entityType: "business_data_source", entityId: source.id, details: checked,
    }, publications);
    if (!wasActive) {
      await logActivity(tx as unknown as Db, {
        companyId,
        ...DEVICE_ACTOR,
        action: "business_finance.device_key_activated",
        entityType: "business_data_source",
        entityId: source.id,
        details: { sourceId: source.id, setupId, keyFingerprint: key.fingerprint },
      }, publications);
    }
    return {
      activated: true,
      keyState: "active",
      sourceId: source.id,
      schedule: { utcTime: BUSINESS_DEVICE_SCHEDULE_UTC },
      backfillDays: BUSINESS_DEVICE_BACKFILL_DAYS,
      resendDays: BUSINESS_RESEND_DAYS,
      windowMaxDays: BUSINESS_INGEST_LIMITS.windowMaxDays,
      currencyLocked: source.providerCurrency,
      timeZoneLocked: source.providerTimeZone,
    };
  });
  for (const publication of publications) publishActivity(publication);
  return response;
}

// ---------------------------------------------------------------------------
// §9.7 Rotate
// ---------------------------------------------------------------------------

/**
 * `POST /device/rotate` (§9.7): a new P-256 SPKI key (the §9.3 secret detector and key parsing, 422
 * `device_report_invalid`) with a fingerprint never seen (409 `device_key_in_use`). One transaction: the old key is
 * revoked (`rotated`, `replaced_by_key_id`), the new one inserted `active`, and the new key takes over the old key's
 * setup (the setup's `device_key_id` becomes the new key and the new key's `setup_id` that setup), so `check`, the
 * re-check and the kit's timer repair keep working after a rotation by hand. For 10 minutes the old key may repeat the
 * identical call and gets the same answer; any other call with it is 401 `device_key_revoked`. It works while the
 * module is off (`device-auth.ts` step 11, review 1a decision 1): only batches wait for the switch.
 */
export async function rotateDeviceKey(
  db: Db,
  input: { auth: BusinessDeviceAuthResult; body: unknown; now: Date },
): Promise<BusinessDeviceRotateResponse> {
  const { auth, now } = input;
  const companyId = auth.companyId;
  const secret = businessDeviceSecretProblem(input.body);
  if (secret) throw financeError("device_report_invalid", "Gizli değer kabul edilmez", { reason: secret });
  const body = businessDeviceRotateSchema.parse(input.body);
  const parsed = parseBusinessDevicePublicKey(body.newPublicKeyPem);
  if (!parsed) throw financeError("device_report_invalid", "The new key must be an EC P-256 (prime256v1) SPKI public key");

  if (auth.rotateRepeat) {
    const [replacement] = auth.key.replacedByKeyId
      ? await db
        .select({ id: businessSourceKeys.id, fingerprint: businessSourceKeys.fingerprint })
        .from(businessSourceKeys)
        .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.id, auth.key.replacedByKeyId)))
      : [];
    if (replacement && replacement.fingerprint === parsed.fingerprint) return { keyId: replacement.id, fingerprint: replacement.fingerprint };
    throw financeError("device_key_revoked", "This device key was revoked");
  }

  const publications: ActivityPublication[] = [];
  const response = await db.transaction(async (tx): Promise<BusinessDeviceRotateResponse> => {
    const source = await lockDeviceSource(tx, companyId, auth.key.sourceId);
    // The setup that names the old key (the one its check belongs to); the new key takes it over.
    const [setup] = await tx
      .select({ id: businessDeviceSetups.id })
      .from(businessDeviceSetups)
      .where(and(
        eq(businessDeviceSetups.companyId, companyId),
        eq(businessDeviceSetups.sourceId, source.id),
        eq(businessDeviceSetups.deviceKeyId, auth.key.id),
      ))
      .limit(1)
      .for("update");
    const key = await lockKey(tx, companyId, auth.key.id);
    if (!key || key.state === "revoked") throw financeError("device_key_revoked", "This device key was revoked");
    if (key.state !== "active") throw financeError("device_key_pending", "Only an active key can rotate");
    const [taken] = await tx
      .select({ id: businessSourceKeys.id })
      .from(businessSourceKeys)
      .where(eq(businessSourceKeys.fingerprint, parsed.fingerprint))
      .limit(1);
    if (taken) throw financeError("device_key_in_use", "This key is already registered; make a new one");
    // Revoke first: one active key per source (the partial unique index is checked per statement).
    await tx
      .update(businessSourceKeys)
      .set({ state: "revoked", revokedAt: now, revokedReason: "rotated" })
      .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.id, key.id)));
    let newKeyId: string;
    try {
      const [inserted] = await tx
        .insert(businessSourceKeys)
        .values({
          companyId,
          sourceId: source.id,
          setupId: setup?.id ?? null,
          publicKeySpki: parsed.pem,
          fingerprint: parsed.fingerprint,
          state: "active",
          activatedAt: now,
          createdAt: now,
        })
        .returning({ id: businessSourceKeys.id });
      if (!inserted) throw new Error("Rotated key insert returned no row");
      newKeyId = inserted.id;
    } catch (error) {
      if (isUniqueViolation(error)) throw financeError("device_key_in_use", "This key is already registered; make a new one");
      throw error;
    }
    await tx
      .update(businessSourceKeys)
      .set({ replacedByKeyId: newKeyId })
      .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.id, key.id)));
    if (setup) {
      await tx
        .update(businessDeviceSetups)
        .set({ deviceKeyId: newKeyId, updatedAt: now })
        .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setup.id)));
    }
    await logActivity(tx as unknown as Db, {
      companyId,
      ...DEVICE_ACTOR,
      action: "business_finance.device_key_rotated",
      entityType: "business_data_source",
      entityId: source.id,
      details: { sourceId: source.id, setupId: setup?.id ?? null, oldFingerprint: key.fingerprint, newFingerprint: parsed.fingerprint },
    }, publications);
    return { keyId: newKeyId, fingerprint: parsed.fingerprint };
  });
  for (const publication of publications) publishActivity(publication);
  return response;
}

// ---------------------------------------------------------------------------
// §9.8 Status
// ---------------------------------------------------------------------------

/** `GET /device/status` (§9.8): the schedule and the day to resume from; nothing else is readable with the key. */
export async function deviceStatus(db: Db, input: { auth: BusinessDeviceAuthResult; now: Date }): Promise<BusinessDeviceStatusResponse> {
  const { auth, now } = input;
  const [source] = await db
    .select()
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, auth.companyId), eq(businessDataSources.id, auth.key.sourceId)));
  if (!source) throw financeError("source_not_accepting", "This source does not accept device data");
  return {
    sourceId: source.id,
    keyState: auth.key.state as BusinessSourceKeyState,
    connectionStatus: source.connectionStatus as BusinessSourceConnectionState,
    schedule: { utcTime: BUSINESS_DEVICE_SCHEDULE_UTC },
    resumeFromDay: businessDeviceResumeFromDay(source, now),
    resendDays: BUSINESS_RESEND_DAYS,
    backfillDays: BUSINESS_DEVICE_BACKFILL_DAYS,
    windowMaxDays: BUSINESS_INGEST_LIMITS.windowMaxDays,
    currencyLocked: source.providerCurrency,
    timeZoneLocked: source.providerTimeZone,
    serverTime: now.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// §9.6 Ingest
// ---------------------------------------------------------------------------

/** Refused-batch codes that show the source as "Hata" (§7.2), with the source error code each one stores. */
const REFUSED_BATCH_STATUS: Partial<Record<BusinessFinanceErrorCode, BusinessSourceErrorCode>> = {
  currency_changed: "currency_changed",
  timezone_changed: "timezone_changed",
  fx_rate_missing: "fx_rate_missing",
  ingest_rows_invalid: "bad_request",
  source_scope: "bad_request",
};

/**
 * A refused device batch shows the source as "Hata" with the code (§7.2; the next accepted batch clears it in the
 * batch writer). `business_finance.source_error` is written once per move from `connected` into `error`.
 */
async function markDeviceBatchRefused(db: Db, input: { companyId: string; sourceId: string; code: BusinessSourceErrorCode; now: Date }) {
  const publications: ActivityPublication[] = [];
  await db.transaction(async (tx) => {
    const [source] = await tx
      .select({ connectionStatus: businessDataSources.connectionStatus, statusCode: businessDataSources.statusCode })
      .from(businessDataSources)
      .where(and(eq(businessDataSources.companyId, input.companyId), eq(businessDataSources.id, input.sourceId), eq(businessDataSources.mode, "device_push")))
      .for("update");
    if (!source || !["connected", "error"].includes(source.connectionStatus)) return;
    if (source.connectionStatus === "error" && source.statusCode === input.code) return;
    await tx
      .update(businessDataSources)
      .set({ connectionStatus: "error", statusCode: input.code, lastError: BUSINESS_SOURCE_ERROR_MESSAGES[input.code], updatedAt: input.now })
      .where(and(eq(businessDataSources.companyId, input.companyId), eq(businessDataSources.id, input.sourceId)));
    if (source.connectionStatus === "connected") {
      await logActivity(tx as unknown as Db, {
        companyId: input.companyId,
        ...DEVICE_ACTOR,
        action: "business_finance.source_error",
        entityType: "business_data_source",
        entityId: input.sourceId,
        details: { sourceId: input.sourceId, code: input.code },
      }, publications);
    }
  });
  for (const publication of publications) publishActivity(publication);
}

/**
 * §9.8: a re-read cursor (`resend_from`) older than the device can still send moves up to that day
 * (`businessDeviceHistoryFloor`), so the batch writer's cover rule (§6.6.8) can move it on and end it; without this a
 * cursor that aged past Apple's 88 days (a long outage) would never be covered and the device would re-send 88 days
 * every day. Runs first in the batch's transaction and takes the batch writer's source lock first (the writer's own
 * order), so it is undone with a refused batch.
 */
async function clampDeviceResendCursor(
  tx: FinanceTx,
  input: { companyId: string; sourceId: string; batchTimeZone: string | null; now: Date },
): Promise<void> {
  await lockBusinessSourceForIngest(tx, input.sourceId);
  const [source] = await tx
    .select({ resendFrom: businessDataSources.resendFrom, providerTimeZone: businessDataSources.providerTimeZone })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, input.companyId), eq(businessDataSources.id, input.sourceId)));
  if (!source?.resendFrom) return;
  const floor = businessDeviceHistoryFloor(businessDeviceReportTimeZone(source.providerTimeZone, input.batchTimeZone), input.now);
  if (source.resendFrom >= floor) return;
  await tx
    .update(businessDataSources)
    .set({ resendFrom: floor })
    .where(and(eq(businessDataSources.companyId, input.companyId), eq(businessDataSources.id, input.sourceId)));
}

/**
 * `POST /device/ingest` (§9.6): the body mapped to the batch writer's shape (`deviceIngestBatch`) and written by
 * `ingestBusinessBatch` in one transaction (dedupe, update in place, the authoritative window, the currency and time
 * zone locks, the setup moving to `connected` on the first batch, one `business_finance.device_ingested` row). The
 * answer carries counts, the request's `window` exactly as sent (growth-pull 1.1.0 compares it deep-equal) and the
 * next `resumeFromDay` only. A refused batch (409 locks, 422 rows or rate, 403 scope) marks the source "Hata" and is
 * re-thrown.
 */
export async function ingestDeviceBatch(
  db: Db,
  input: { auth: BusinessDeviceAuthResult; body: BusinessDeviceIngestBody; now: Date },
): Promise<BusinessDeviceIngestResponse> {
  const { auth, now } = input;
  const companyId = auth.companyId;
  const sourceId = auth.key.sourceId;
  const publications: ActivityPublication[] = [];
  try {
    const batch = deviceIngestBatch(input.body, now);
    // Fork (finance campaign panel, 2026-12-03): keyword rows are checked before anything is written.
    const keywordRows = input.body.keywordRows;
    if (keywordRows !== undefined) validateDeviceKeywordRows(keywordRows, batch.window);
    const outcome = await db.transaction(async (tx) => {
      await clampDeviceResendCursor(tx, { companyId, sourceId, batchTimeZone: batch.providerTimeZone, now });
      const result = await ingestBusinessBatch(tx, publications, {
        companyId,
        source: { id: sourceId, companyId },
        writer: { kind: "device", keyId: auth.key.id, keyFingerprint: auth.key.fingerprint },
        batch,
        now,
      });
      // After the campaign rows, so each campaign a keyword row names exists. The answer stays as it was (growth-pull
      // 1.1.0 compares its `window` deep-equal and ignores unknown fields; nothing is added to it).
      if (keywordRows !== undefined) {
        await writeDeviceKeywordRows(tx, {
          companyId,
          sourceId,
          window: batch.window,
          currency: batch.currency,
          batchKey: batch.batchKey,
          rows: keywordRows,
          now,
        });
      }
      const [source] = await tx
        .select({ resendFrom: businessDataSources.resendFrom, lastDataDay: businessDataSources.lastDataDay, providerTimeZone: businessDataSources.providerTimeZone })
        .from(businessDataSources)
        .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, sourceId)));
      return { result, resumeFromDay: businessDeviceResumeFromDay(source ?? { resendFrom: null, lastDataDay: batch.window.to, providerTimeZone: null }, now) };
    });
    for (const publication of publications) publishActivity(publication);
    const { result } = outcome;
    return {
      batchKey: result.batchKey,
      window: { from: result.window.from, to: result.window.to },
      ledger: result.ledger,
      measures: result.measures,
      campaigns: result.campaigns,
      resumeFromDay: outcome.resumeFromDay,
    };
  } catch (error) {
    const code = businessIngestErrorCode(error);
    const status = code ? REFUSED_BATCH_STATUS[code] : undefined;
    if (status) await markDeviceBatchRefused(db, { companyId, sourceId, code: status, now });
    throw error;
  }
}
