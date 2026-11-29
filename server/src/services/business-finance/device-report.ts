/**
 * Fork (finance): the device kit's setup report (doc/business-finance.md §7.4.3, §9.3).
 *
 * - `assertBoundSetupRun`: the only caller accepted is the setup's agent in a live run on the setup task (or its
 *   re-check task), placed by Paperclip on the setup's environment (an active `environment_leases` row of that run).
 * - `businessDeviceSecretProblem`: the §9.3 secret detector (also used by the rotation in `device-channel.ts`).
 * - `reportDeviceSetup`: public keys only; the device key is stored `pending`, the provider public key on the setup;
 *   a failure report ends the setup `failed`.
 * - `providerKeyUsedByAnotherSource`: one Mac's provider key serves one source of the company (409
 *   `device_provider_key_in_use`, board decision of 2026-11-28); the refused setup ends `failed` with that code.
 *
 * Split out of `device-setup.ts` (the setup lifecycle), which would otherwise pass 1,000 lines. Every query filters by
 * `company_id` (H5); nothing secret is read or stored (H3). Lock order: source row, then setup rows, then key rows; a
 * keys report takes its provider-key lock (a transaction advisory lock, taken nowhere else) before the source row.
 */
import type { Request } from "express";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  activityLog,
  businessDataSources,
  businessDeviceSetups,
  businessSourceKeys,
  environmentLeases,
  heartbeatRuns,
  type Db,
} from "@paperclipai/db";
import {
  BUSINESS_DEVICE_ALLOWED_ROLES,
  businessDeviceReportSchema,
  type BusinessDeviceKitFailureCode,
  type BusinessDeviceReportResponse,
} from "@paperclipai/shared";
import { isUniqueViolation } from "../../db-errors.js";
import { HttpError } from "../../errors.js";
import { assertCompanyAccess } from "../../routes/authz.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { financeError } from "./access.js";
import { parseBusinessDevicePublicKey } from "./device-auth.js";
import {
  deviceSetupExpired,
  deviceSetupOpen,
  lockSourceRow,
  releaseSourceAfterSetup,
  settleExpiredDeviceSetups,
  type BusinessDeviceSetupRow,
} from "./device-setup.js";
import type { FinanceDbExecutor } from "./sources.js";

type SetupRow = BusinessDeviceSetupRow;

/**
 * §9.3 (board decision, 2026-11-28): a provider key that another non-archived source of the same company uses may not
 * serve this source too (409 `device_provider_key_in_use`). growth-pull keeps one Apple Ads key per Mac, so one Mac
 * serves one Apple Ads source and the same account is never read for two sources. "Uses": the key is the provider key
 * of an open setup of that source, or of the setup that holds that source's device key — active, or pending after a
 * failed re-check stopped it (it comes back with a passing check). A new setup of the same source may reuse its key.
 * Company-local, so it reveals nothing across companies.
 */
export async function providerKeyUsedByAnotherSource(
  executor: FinanceDbExecutor,
  input: { companyId: string; sourceId: string; fingerprint: string; now: Date },
): Promise<boolean> {
  const setups = await executor
    .select({
      id: businessDeviceSetups.id,
      sourceId: businessDeviceSetups.sourceId,
      status: businessDeviceSetups.status,
      expiresAt: businessDeviceSetups.expiresAt,
      deviceKeyId: businessDeviceSetups.deviceKeyId,
    })
    .from(businessDeviceSetups)
    .innerJoin(
      businessDataSources,
      and(eq(businessDataSources.id, businessDeviceSetups.sourceId), eq(businessDataSources.companyId, businessDeviceSetups.companyId)),
    )
    .where(and(
      eq(businessDeviceSetups.companyId, input.companyId),
      eq(businessDeviceSetups.providerKeyFingerprint, input.fingerprint),
      ne(businessDeviceSetups.sourceId, input.sourceId),
      isNull(businessDataSources.archivedAt),
    ));
  if (setups.length === 0) return false;
  if (setups.some((setup) => deviceSetupOpen(setup, input.now))) return true;
  const keys = await executor
    .select({ id: businessSourceKeys.id, setupId: businessSourceKeys.setupId, state: businessSourceKeys.state })
    .from(businessSourceKeys)
    .where(and(
      eq(businessSourceKeys.companyId, input.companyId),
      inArray(businessSourceKeys.sourceId, [...new Set(setups.map((setup) => setup.sourceId))]),
      inArray(businessSourceKeys.state, ["pending", "active"]),
    ));
  return setups.some((setup) => {
    // The setup names its key; a key made by rotation names the setup it took over (§9.7).
    const held = keys.find((key) => key.id === setup.deviceKeyId || key.setupId === setup.id);
    if (!held) return false;
    return held.state === "active" || setup.status === "active" || setup.status === "connected";
  });
}

function isProviderKeyInUse(error: unknown): boolean {
  return error instanceof HttpError && (error.details as { code?: unknown } | undefined)?.code === "device_provider_key_in_use";
}

/**
 * A setup whose device's provider key serves another source cannot finish on that device: after the 409 it ends
 * `failed` with `failureCode: "device_provider_key_in_use"` (the screen names the reason; the owner starts again on
 * another device), and a source left `setting_up` goes back to `not_connected`. Its own transaction, after the refused
 * one; a setup that moved on meanwhile is left alone.
 */
async function failSetupForProviderKey(
  db: Db,
  input: {
    companyId: string;
    setupId: string;
    sourceId: string;
    kit: { name: string; version: string; sha256: string };
    now: Date;
    agentActivity: { actorType: "agent"; actorId: string; agentId: string; runId: string };
  },
): Promise<void> {
  const { companyId, setupId, sourceId, now } = input;
  const publications: ActivityPublication[] = [];
  await db.transaction(async (tx) => {
    await lockSourceRow(tx, companyId, sourceId);
    const [locked] = await tx
      .select()
      .from(businessDeviceSetups)
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)))
      .for("update");
    if (!locked || !deviceSetupOpen(locked, now) || locked.status !== "task_queued") return;
    await tx
      .update(businessDeviceSetups)
      .set({ status: "failed", failureCode: "device_provider_key_in_use", kit: input.kit, finishedAt: now, updatedAt: now })
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)));
    await releaseSourceAfterSetup(tx, { companyId, sourceId, now });
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        ...input.agentActivity,
        action: "business_finance.device_setup_failed",
        entityType: "business_device_setup",
        entityId: setupId,
        details: { setupId, sourceId, failureCode: "device_provider_key_in_use" },
      },
      publications,
    );
  });
  for (const publication of publications) publishActivity(publication);
}

/** Longest string the setup report may carry (a P-256 SPKI PEM is about 180 characters). */
export const BUSINESS_DEVICE_REPORT_MAX_FIELD_LENGTH = 2_000;
const REPORT_MAX_DEPTH = 6;
const REPORT_MAX_STRINGS = 100;

/** Why a report caller is not the bound run (logged as a fixed reason, never a value). */
export type BoundSetupRunRefusal = "not_run_token" | "company_access" | "wrong_agent" | "run_not_running" | "wrong_issue" | "no_lease";

/**
 * §7.4.3: the caller is the setup's agent inside a live run on the setup task (or its re-check task), placed by
 * Paperclip on the setup's environment. Proof, in order: a signed run token (`agent_jwt` with a run id; long-lived
 * agent keys are refused because their run id header is unsigned) of this company that passes company access; the
 * setup's agent; its `heartbeat_runs` row `running` on the setup task or the re-check task (`issue_id`, else
 * `context_snapshot->>'issueId'`); an `active` `environment_leases` row of that run on the setup's environment.
 *
 * The lease proof holds for a resumed Mac Fleet reusable lease too: `environmentService.acquireLease` retires the
 * previous run's retained row and inserts a new active row carrying the new run id (`replacesReusableLeaseId`), and a
 * same-run reacquisition reactivates that run's own row (`reusesReusableLeaseId`); the device-setup tests exercise
 * the handoff. The doc's fallback (`resolveRunEnvironment` in place of the lease) is therefore not used: it would
 * only say where a run would go, not where it went.
 */
export async function assertBoundSetupRun(
  db: Db,
  req: Request,
  setup: Pick<SetupRow, "companyId" | "agentId" | "environmentId" | "issueId" | "recheckIssueId">,
): Promise<{ ok: true; agentId: string; runId: string } | { ok: false; reason: BoundSetupRunRefusal }> {
  const actor = req.actor;
  if (actor.type !== "agent" || actor.source !== "agent_jwt" || !actor.runId || !actor.agentId) return { ok: false, reason: "not_run_token" };
  if (actor.companyId !== setup.companyId) return { ok: false, reason: "wrong_agent" };
  try {
    assertCompanyAccess(req, setup.companyId);
  } catch {
    return { ok: false, reason: "company_access" };
  }
  if (!setup.agentId || actor.agentId !== setup.agentId) return { ok: false, reason: "wrong_agent" };
  const runId = actor.runId;
  const [run] = await db
    .select({ status: heartbeatRuns.status, issueId: heartbeatRuns.issueId, contextSnapshot: heartbeatRuns.contextSnapshot })
    .from(heartbeatRuns)
    .where(and(eq(heartbeatRuns.id, runId), eq(heartbeatRuns.companyId, setup.companyId), eq(heartbeatRuns.agentId, setup.agentId)));
  if (!run || run.status !== "running") return { ok: false, reason: "run_not_running" };
  const contextIssueId = typeof run.contextSnapshot?.issueId === "string" ? run.contextSnapshot.issueId : null;
  const runIssueId = run.issueId ?? contextIssueId;
  const taskIds = [setup.issueId, setup.recheckIssueId].filter((id): id is string => Boolean(id));
  if (!runIssueId || !taskIds.includes(runIssueId)) return { ok: false, reason: "wrong_issue" };
  if (!setup.environmentId) return { ok: false, reason: "no_lease" };
  const [lease] = await db
    .select({ id: environmentLeases.id })
    .from(environmentLeases)
    .where(and(
      eq(environmentLeases.companyId, setup.companyId),
      eq(environmentLeases.heartbeatRunId, runId),
      eq(environmentLeases.status, "active"),
      eq(environmentLeases.environmentId, setup.environmentId),
    ))
    .limit(1);
  if (!lease) return { ok: false, reason: "no_lease" };
  return { ok: true, agentId: setup.agentId, runId };
}

/** What the §9.3 secret detector found in a report or rotation body, or null. */
export type BusinessDeviceSecretProblem = "private_key" | "jwt" | "token_prefix" | "too_long" | "too_deep" | "too_many_values";

const PRIVATE_KEY_PATTERN = /PRIVATE\s+KEY/i;
const JWT_PATTERN = /eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]*/;
const TOKEN_PREFIX_PATTERN = /(?<![A-Za-z0-9])(?:sk-|pcp_|ghp_|secret_live_)/i;

/**
 * §9.3: refuses a body that carries anything secret-looking — a `PRIVATE KEY` PEM block, a JWT-shaped string, the
 * prefixes `sk-`, `pcp_`, `ghp_` and `secret_live_`, or an over-long field — in any value or key, before the schema
 * runs (so an unknown field cannot carry one either). Public SPKI PEMs pass: base64 has no `.`, `-` or `_`.
 */
export function businessDeviceSecretProblem(body: unknown): BusinessDeviceSecretProblem | null {
  let strings = 0;
  const visit = (value: unknown, depth: number): BusinessDeviceSecretProblem | null => {
    if (depth > REPORT_MAX_DEPTH) return "too_deep";
    if (typeof value === "string") {
      if (++strings > REPORT_MAX_STRINGS) return "too_many_values";
      if (value.length > BUSINESS_DEVICE_REPORT_MAX_FIELD_LENGTH) return "too_long";
      if (PRIVATE_KEY_PATTERN.test(value)) return "private_key";
      if (JWT_PATTERN.test(value)) return "jwt";
      if (TOKEN_PREFIX_PATTERN.test(value)) return "token_prefix";
      return null;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        const problem = visit(item, depth + 1);
        if (problem) return problem;
      }
      return null;
    }
    if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
        const problem = visit(key, depth + 1) ?? visit(item, depth + 1);
        if (problem) return problem;
      }
    }
    return null;
  };
  return visit(body, 0);
}

/** `POST /device-setups/:id/report` answer to a failure report. */
export interface BusinessDeviceReportFailureResponse {
  setupId: string;
  sourceId: string;
  status: "failed";
  failureCode: BusinessDeviceKitFailureCode;
}

export interface ReportDeviceSetupInput {
  companyId: string;
  setupId: string;
  body: unknown;
  now: Date;
  /** The server's public URL (`authPublicBaseUrl`); the LaunchAgent calls it outside any run (§9.3). */
  publicBaseUrl: string;
}

function deviceRoutes(companyId: string): BusinessDeviceReportResponse["routes"] {
  const base = `/api/companies/${companyId}/business-finance/device`;
  return { check: `${base}/check`, ingest: `${base}/ingest`, rotate: `${base}/rotate`, status: `${base}/status` };
}

/**
 * The one answer of every refused report caller (§7.4.3, review 1a #7): a caller that is not a run token of the path
 * company, a setup that is missing or another company's, and a run token that is not the setup's bound run all get
 * this 403, so the answer never tells whether a setup exists.
 */
const REPORT_REFUSED_MESSAGE = "Bu rapor yalnız kurulum görevinin bu cihazdaki çalışmasından gelir";
const REPORT_REJECTED_ACTION = "business_finance.device_report_rejected";

/**
 * Writes `business_finance.device_report_rejected` at most once per agent and setup per hour (review 1a #7), like
 * the device router's once per key per hour. Only run tokens of the company get here (an agent of the company; a
 * caller refused before the setup is read writes nothing). The hour is the database clock's, like `created_at`;
 * a transaction advisory lock per agent and setup keeps two refusals at once from both writing.
 */
async function logReportRejected(db: Db, input: { companyId: string; setupId: string; agentId: string; code: string; reason: string }) {
  const { companyId, setupId, agentId } = input;
  const publications: ActivityPublication[] = [];
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`paperclip:business-finance:report-rejected:${companyId}:${setupId}:${agentId}`}, 0))`);
    const [recent] = await tx
      .select({ id: activityLog.id })
      .from(activityLog)
      .where(and(
        eq(activityLog.companyId, companyId),
        eq(activityLog.agentId, agentId),
        eq(activityLog.action, REPORT_REJECTED_ACTION),
        eq(activityLog.entityType, "business_device_setup"),
        eq(activityLog.entityId, setupId),
        sql`${activityLog.createdAt} > now() - interval '1 hour'`,
      ))
      .limit(1);
    if (recent) return;
    // No run id: a refused caller's run may not exist (activity_log.run_id is a foreign key).
    await logActivity(tx as unknown as Db, {
      companyId,
      actorType: "agent",
      actorId: agentId,
      agentId,
      runId: null,
      action: REPORT_REJECTED_ACTION,
      entityType: "business_device_setup",
      entityId: setupId,
      details: { setupId, code: input.code, reason: input.reason },
    }, publications);
  });
  for (const publication of publications) publishActivity(publication);
}

/**
 * The kit's report (§7.4.3, §9.3). Order: a run token of the path company, checked before anything is read, then the
 * setup of this company, then the bound run — one 403 `setup_agent_required` for all three (only the last writes a
 * rejection row, with a fixed reason, at most once per agent and setup per hour) — then
 * the setup open (409 `device_setup_closed`), the secret detector (422 `device_report_invalid`), the strict body
 * (400), then for `kind: "keys"` both keys as EC prime256v1 SPKI (422), an identical repeat answered alike or other
 * keys refused (409 `device_keys_already_reported`), a provider key no other source of the company uses (409
 * `device_provider_key_in_use`, serialized per company and provider key; the setup then ends `failed` with that code),
 * a device key never seen before (409 `device_key_in_use`). The provider public key and fingerprints go on the setup and
 * the device key into `business_source_keys` as `pending`; `kind: "failure"` ends the setup `failed` with the kit's code.
 */
export async function reportDeviceSetup(
  db: Db,
  req: Request,
  input: ReportDeviceSetupInput,
): Promise<BusinessDeviceReportResponse | BusinessDeviceReportFailureResponse> {
  const { companyId, setupId, now } = input;
  const actor = req.actor;
  // Before any read: anyone but a run token of this company gets the fixed answer and writes nothing.
  if (actor.type !== "agent" || actor.source !== "agent_jwt" || !actor.runId || !actor.agentId || actor.companyId !== companyId) {
    throw financeError("setup_agent_required", REPORT_REFUSED_MESSAGE);
  }
  const callerAgentId = actor.agentId;
  const [setup] = await db
    .select()
    .from(businessDeviceSetups)
    .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)));
  if (!setup) throw financeError("setup_agent_required", REPORT_REFUSED_MESSAGE);
  const bound = await assertBoundSetupRun(db, req, setup);
  if (!bound.ok) {
    await logReportRejected(db, { companyId, setupId, agentId: callerAgentId, code: "setup_agent_required", reason: bound.reason });
    throw financeError("setup_agent_required", REPORT_REFUSED_MESSAGE);
  }
  if (!deviceSetupOpen(setup, now)) {
    if (deviceSetupExpired(setup, now)) await settleExpiredDeviceSetups(db, { companyId, setupId, now });
    throw financeError("device_setup_closed", "Bu kurulum kapandı ya da süresi doldu");
  }
  const secret = businessDeviceSecretProblem(input.body);
  if (secret) {
    await logReportRejected(db, { companyId, setupId, agentId: bound.agentId, code: "device_report_invalid", reason: secret });
    throw financeError("device_report_invalid", "Gizli değer kabul edilmez", { reason: secret });
  }
  const body = businessDeviceReportSchema.parse(input.body);
  const agentActivity = { actorType: "agent" as const, actorId: bound.agentId, agentId: bound.agentId, runId: bound.runId };
  const [source] = await db
    .select()
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, setup.sourceId)));
  if (!source || source.archivedAt) throw financeError("device_setup_closed", "Bu kurulumun kaynağı artık yok");

  if (body.kind === "failure") {
    if (setup.status !== "task_queued") throw financeError("device_keys_already_reported", "Bu kurulumun anahtarları zaten bildirildi");
    const publications: ActivityPublication[] = [];
    await db.transaction(async (tx) => {
      await lockSourceRow(tx, companyId, setup.sourceId);
      const [locked] = await tx
        .select()
        .from(businessDeviceSetups)
        .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)))
        .for("update");
      if (!locked || !deviceSetupOpen(locked, now)) throw financeError("device_setup_closed", "Bu kurulum kapandı ya da süresi doldu");
      if (locked.status !== "task_queued") throw financeError("device_keys_already_reported", "Bu kurulumun anahtarları zaten bildirildi");
      await tx
        .update(businessDeviceSetups)
        .set({ status: "failed", failureCode: body.code, kit: body.kit, finishedAt: now, updatedAt: now })
        .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)));
      await releaseSourceAfterSetup(tx, { companyId, sourceId: setup.sourceId, now });
      await logActivity(
        tx as unknown as Db,
        {
          companyId,
          ...agentActivity,
          action: "business_finance.device_setup_failed",
          entityType: "business_device_setup",
          entityId: setupId,
          details: { setupId, sourceId: setup.sourceId, failureCode: body.code },
        },
        publications,
      );
    });
    for (const publication of publications) publishActivity(publication);
    return { setupId, sourceId: setup.sourceId, status: "failed", failureCode: body.code };
  }

  const providerKey = parseBusinessDevicePublicKey(body.providerPublicKeyPem);
  const deviceKey = parseBusinessDevicePublicKey(body.devicePublicKeyPem);
  if (!providerKey || !deviceKey) {
    await logReportRejected(db, { companyId, setupId, agentId: bound.agentId, code: "device_report_invalid", reason: "public_key" });
    throw financeError("device_report_invalid", "Anahtarlar EC P-256 (prime256v1) SPKI açık anahtarı olmalı");
  }
  if (providerKey.fingerprint === deviceKey.fingerprint) {
    throw financeError("device_report_invalid", "Sağlayıcı anahtarı ile gönderme anahtarı aynı olamaz");
  }
  const answer = (deviceKeyId: string): BusinessDeviceReportResponse => ({
    setupId,
    companyId,
    sourceId: source.id,
    sourceKey: source.key,
    deviceKeyId,
    deviceKeyFingerprint: deviceKey.fingerprint,
    providerKeyFingerprint: providerKey.fingerprint,
    publicBaseUrl: input.publicBaseUrl,
    routes: deviceRoutes(companyId),
    expectedAccountCount: source.expectedAccountCount,
    allowedRoles: [...(BUSINESS_DEVICE_ALLOWED_ROLES as Record<string, readonly string[]>)[source.service] ?? []],
    next: "configure",
  });
  const repeatAnswer = async (current: SetupRow): Promise<BusinessDeviceReportResponse> => {
    if (!current.deviceKeyId) throw financeError("device_keys_already_reported", "Bu kurulumun anahtarları zaten bildirildi");
    const [stored] = await db
      .select({ id: businessSourceKeys.id, fingerprint: businessSourceKeys.fingerprint })
      .from(businessSourceKeys)
      .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.id, current.deviceKeyId)));
    const identical = stored?.fingerprint === deviceKey.fingerprint
      && current.providerKeyFingerprint === providerKey.fingerprint
      && Boolean(current.providerKeyReused) === body.providerKeyReused;
    if (!identical || !stored) throw financeError("device_keys_already_reported", "Bu kuruluma başka anahtarlar bildirilmiş");
    return answer(stored.id);
  };
  if (setup.status !== "task_queued") return repeatAnswer(setup);

  const publications: ActivityPublication[] = [];
  const transaction = db.transaction(async (tx): Promise<{ repeat: SetupRow } | { keyId: string }> => {
    // Two setups reporting the same provider key at once cannot both pass the check below.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`paperclip:business-finance:provider-key:${companyId}:${providerKey.fingerprint}`}, 0))`);
    // The source row before the setup row (review 1a #9): the key insert below takes KEY SHARE on the source row, so
    // locking the setup first would deadlock with cancel, restart or disconnect, which lock the source row first.
    await lockSourceRow(tx, companyId, setup.sourceId);
    const [locked] = await tx
      .select()
      .from(businessDeviceSetups)
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)))
      .for("update");
    if (!locked || !deviceSetupOpen(locked, now)) throw financeError("device_setup_closed", "Bu kurulum kapandı ya da süresi doldu");
    if (locked.status !== "task_queued") return { repeat: locked };
    if (await providerKeyUsedByAnotherSource(tx, { companyId, sourceId: setup.sourceId, fingerprint: providerKey.fingerprint, now })) {
      throw financeError(
        "device_provider_key_in_use",
        "Bu cihazın sağlayıcı anahtarı bu şirketin başka bir kaynağında kullanılıyor; bir cihaz yalnız bir Apple Ads kaynağına hizmet eder",
      );
    }
    const [taken] = await tx
      .select({ id: businessSourceKeys.id })
      .from(businessSourceKeys)
      .where(eq(businessSourceKeys.fingerprint, deviceKey.fingerprint))
      .limit(1);
    if (taken) throw financeError("device_key_in_use", "Bu gönderme anahtarı zaten kayıtlı; cihaz yeni bir anahtar üretmeli");
    let keyId: string;
    try {
      const [inserted] = await tx
        .insert(businessSourceKeys)
        .values({
          companyId,
          sourceId: setup.sourceId,
          setupId,
          publicKeySpki: deviceKey.pem,
          fingerprint: deviceKey.fingerprint,
          state: "pending",
          createdAt: now,
        })
        .returning({ id: businessSourceKeys.id });
      if (!inserted) throw new Error("Device key insert returned no row");
      keyId = inserted.id;
    } catch (error) {
      if (isUniqueViolation(error)) throw financeError("device_key_in_use", "Bu gönderme anahtarı zaten kayıtlı; cihaz yeni bir anahtar üretmeli");
      throw error;
    }
    await tx
      .update(businessDeviceSetups)
      .set({
        status: "keys_reported",
        providerPublicKeyPem: providerKey.pem,
        providerKeyFingerprint: providerKey.fingerprint,
        providerKeyReused: body.providerKeyReused,
        deviceKeyId: keyId,
        kit: body.kit,
        updatedAt: now,
      })
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)));
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        ...agentActivity,
        action: "business_finance.device_keys_reported",
        entityType: "business_device_setup",
        entityId: setupId,
        details: {
          setupId,
          sourceId: setup.sourceId,
          deviceKeyFingerprint: deviceKey.fingerprint,
          providerKeyFingerprint: providerKey.fingerprint,
          providerKeyReused: body.providerKeyReused,
        },
      },
      publications,
    );
    return { keyId };
  });
  let outcome: { repeat: SetupRow } | { keyId: string };
  try {
    outcome = await transaction;
  } catch (error) {
    if (isProviderKeyInUse(error)) {
      await failSetupForProviderKey(db, { companyId, setupId, sourceId: setup.sourceId, kit: body.kit, now, agentActivity });
    }
    throw error;
  }
  for (const publication of publications) publishActivity(publication);
  if ("repeat" in outcome) return repeatAnswer(outcome.repeat);
  return answer(outcome.keyId);
}
