/**
 * Fork (finance): the device setup lifecycle ("Cihazda kurulum", doc/business-finance.md §7.4–§7.5, §9.3).
 *
 * - `startDeviceSetup` (§7.4.2): checks the device agent, its pinned environment and the Apple guard, then in one
 *   transaction inserts the setup and the fixed setup task (`issueService.create`), and wakes the agent after commit.
 * - `confirmDeviceProviderDone`, `requestDeviceRecheck`, `cancelDeviceSetup`: the owner's buttons ("Yaptım",
 *   "Tekrar kontrol et", "Kurulumu iptal et").
 * - `disconnectDevicePushSource` (§7.5): the device half of "Bağlantıyı kes", inside the caller's transaction.
 * - Expiry is computed at read time (`deviceSetupExpired`); the next mutation stores `expired` (§7.4.5). Only a setup
 *   that has not activated expires: an `active` setup (key working, no batch yet) stays open until its first batch.
 * - `deviceSetupHoldingLiveKey`: the setup naming the source's active (else stopped, pending) key; "Tekrar kontrol et"
 *   and the screen (`displayedDeviceSetup` in `device-setup-view.ts`) fall back to it.
 *
 * The kit's report (§7.4.3, §9.3) is in `device-report.ts`, the signed device routes (check, rotate, status, ingest)
 * in `device-channel.ts`, the views in `device-setup-view.ts`. Every query filters by `company_id` (H5). Nothing here
 * reads or stores a secret: the device channel keeps only public keys and fingerprints (H3). Lock order, in every
 * transaction of the device channel: the source row, then setup rows, then key rows.
 */
import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, isNull, lte, ne, notInArray, or, type SQL } from "drizzle-orm";
import {
  agents,
  businessDataSources,
  businessDeviceSetups,
  businessSourceKeys,
  issues,
  type Db,
} from "@paperclipai/db";
import {
  BUSINESS_DEVICE_KIT_COMMAND,
  BUSINESS_DEVICE_SETUP_OPEN_STATES,
  BUSINESS_SETUP_EXPIRES_DAYS,
  type BusinessDeviceSetupStartBody,
  type BusinessSourceKeyRevokeReason,
} from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { logActivity, publishActivity, type ActivityPublication } from "../activity-log.js";
import { assertEnvironmentSelectionForCompany } from "../environment-selection.js";
import { environmentService } from "../environments.js";
import { deviceForEnvironment } from "../execution-devices.js";
import { queueIssueAssignmentWakeup, type IssueAssignmentWakeupDeps } from "../issue-assignment-wakeup.js";
import { executeIssuePostCommitActions, issueService, type IssuePostCommitAction } from "../issues.js";
import { resolveRunEnvironment } from "../resource-waits/run-environment.js";
import { financeError } from "./access.js";
import { loadBusinessSource, type BusinessDataSourceRow, type FinanceDbExecutor, type FinanceTx } from "./sources.js";

export type BusinessDeviceSetupRow = typeof businessDeviceSetups.$inferSelect;
type SetupRow = BusinessDeviceSetupRow;

/** Who changes a setup: the owner (routes) or the system (a disconnect started by another flow). */
export type BusinessDeviceSetupActor = { actorType: "user"; actorId: string } | { actorType: "system"; actorId: string };

const OPEN_STATES = [...BUSINESS_DEVICE_SETUP_OPEN_STATES];
/** Open states that expire (§7.4.5): every open state but `active`, the setups that have not activated yet. */
const EXPIRING_STATES = OPEN_STATES.filter((state) => state !== "active");
/**
 * States in which the kit's signed check and the owner's "Tekrar kontrol et" are accepted (§7.4.4, §9.5):
 * `keys_reported` covers the §9.12 reuse path; `active` and `connected` let a working source be checked again (board
 * decision, 2026-11-28). `connected` is closed and never expires.
 */
export const BUSINESS_DEVICE_CHECK_STATES = ["keys_reported", "provider_done", "check_failed", "active", "connected"] as const;
const CLOSED_ISSUE_STATUSES = ["done", "cancelled"];
/** An agent in one of these states cannot run the setup (422 `agent_inactive`). */
const INACTIVE_AGENT_STATUSES: ReadonlySet<string> = new Set(["terminated", "pending_approval", "paused"]);
const DAY_MS = 86_400_000;

// ---------------------------------------------------------------------------
// Expiry, task texts and small helpers
// ---------------------------------------------------------------------------

/**
 * A setup that has not activated reads as expired past `expires_at` (§7.4.5). An `active` setup (its key works, no
 * batch yet) never expires: it waits for its first batch, which a module that is off refuses.
 */
export function deviceSetupExpired(setup: Pick<SetupRow, "status" | "expiresAt">, now: Date): boolean {
  return (EXPIRING_STATES as string[]).includes(setup.status) && setup.expiresAt.getTime() <= now.getTime();
}

/** SQL twin of `deviceSetupOpen` for queries: an `active` setup, or another open setup not past its expiry. */
export function openDeviceSetupWhere(now: Date): SQL {
  return or(
    eq(businessDeviceSetups.status, "active"),
    and(inArray(businessDeviceSetups.status, EXPIRING_STATES), gt(businessDeviceSetups.expiresAt, now)),
  ) as SQL;
}

/** The status a setup reads as: a setup that has not activated is `expired` past its expiry. */
export function effectiveDeviceSetupStatus(setup: Pick<SetupRow, "status" | "expiresAt">, now: Date): string {
  return deviceSetupExpired(setup, now) ? "expired" : setup.status;
}

/** True for a setup that is open and not past its expiry. */
export function deviceSetupOpen(setup: Pick<SetupRow, "status" | "expiresAt">, now: Date): boolean {
  return (OPEN_STATES as string[]).includes(setup.status) && !deviceSetupExpired(setup, now);
}

/** A source key as `businessSlug` makes it (with `freeSourceKey`'s `-<n>`): dash-separated `[a-z0-9]` words. */
const TASK_SOURCE_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TASK_SOURCE_KEY_MAX_LENGTH = 64;
const TASK_SETUP_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The only variable parts a device task may carry (review 1a #1): the source key, a `[a-z0-9-]` slug, and the setup
 * id, a UUID. Free text (a source or project name that any agent able to rename the project may set) never reaches
 * the device agent, whose role rule runs exactly one command. Anything else is refused before a task exists.
 */
function taskSafe(value: string, kind: "sourceKey" | "setupId"): string {
  const ok = kind === "sourceKey"
    ? value.length <= TASK_SOURCE_KEY_MAX_LENGTH && TASK_SOURCE_KEY_PATTERN.test(value)
    : TASK_SETUP_ID_PATTERN.test(value);
  if (!ok) throw new Error(`A finance device task needs a ${kind === "sourceKey" ? "[a-z0-9-] source key" : "UUID setup id"}`);
  return value;
}

const TASK_RULES = [
  "Kurallar:",
  "- Başka komut çalıştırma.",
  "- Anahtar dosyalarını ve config.json dosyasını açma, kopyalama, yazdırma.",
  "- Hiçbir değeri sohbete, göreve ya da yoruma yazma.",
  "- Komut hata verirse yalnız hata kodunu yorum olarak yaz.",
  "Komut bitince görevi kapat.",
];

/**
 * The fixed setup task (§7.4.2), written to the device agents' role-file rule (phase0-facts): the title starts
 * "Finans kurulumu: ", the description's first line says the task comes from Finans, and it holds exactly one
 * command, the kit's `setup`. Every line is fixed words plus the source key or the setup id (never a name), so the
 * agent gets no other instruction from Finance.
 */
export function deviceSetupTaskTexts(input: { sourceKey: string; setupId: string }): { title: string; description: string } {
  return {
    title: `Finans kurulumu: ${taskSafe(input.sourceKey, "sourceKey")}`,
    description: [
      "Bu görev Finans › Kaynaklar ekranından sahibin isteğiyle açıldı.",
      "Yapılacak tek iş: bu cihazda şu komutu çalıştır ve çıktısının son satırını yorum olarak yaz.",
      "",
      `    ${BUSINESS_DEVICE_KIT_COMMAND} setup --setup ${taskSafe(input.setupId, "setupId")}`,
      "",
      ...TASK_RULES,
    ].join("\n"),
  };
}

/** The fixed "Tekrar kontrol et" task (§7.4.4): a Finans first line and exactly the kit's `check` for the source key. */
export function deviceRecheckTaskTexts(input: { sourceKey: string }): { title: string; description: string } {
  const sourceKey = taskSafe(input.sourceKey, "sourceKey");
  return {
    title: `Finans kontrolü: ${sourceKey}`,
    description: [
      "Bu görev Finans › Kaynaklar ekranından sahibin isteğiyle açıldı (Tekrar kontrol et).",
      "Yapılacak tek iş: bu cihazda şu komutu çalıştır ve çıktısının son satırını yorum olarak yaz.",
      "",
      `    ${BUSINESS_DEVICE_KIT_COMMAND} check --source ${sourceKey}`,
      "",
      ...TASK_RULES,
    ].join("\n"),
  };
}

/** The command the owner runs on the device in step 5 (§7.4.4). */
export function deviceConfigureCommand(sourceKey: string): string {
  return `${BUSINESS_DEVICE_KIT_COMMAND} configure --source ${sourceKey}`;
}

/**
 * What a setup mutation leaves for after its commit: activity publications and the issue service's post-commit
 * actions (a cancelled task may stop a run that waits for an answer). `finishSetupEffects` runs both.
 */
export interface BusinessDeviceSetupEffects {
  publications: ActivityPublication[];
  postCommitActions: IssuePostCommitAction[];
}

function newEffects(): BusinessDeviceSetupEffects {
  return { publications: [], postCommitActions: [] };
}

/** Publishes the activity rows and runs the issue post-commit actions of a committed setup mutation. */
export async function finishSetupEffects(db: Db, effects: BusinessDeviceSetupEffects): Promise<void> {
  for (const publication of effects.publications) publishActivity(publication);
  await executeIssuePostCommitActions(db, effects.postCommitActions);
}

/**
 * Cancels the open tasks of a setup (its setup task and its "Tekrar kontrol et" task) through the issue service,
 * in the caller's transaction, with one `issue.updated` row each. Done and cancelled tasks stay as they are.
 */
async function cancelSetupTasks(
  tx: FinanceTx,
  input: { companyId: string; setup: Pick<SetupRow, "id" | "issueId" | "recheckIssueId">; actor: BusinessDeviceSetupActor; effects: BusinessDeviceSetupEffects },
): Promise<number> {
  const issueIds = [input.setup.issueId, input.setup.recheckIssueId].filter((id): id is string => Boolean(id));
  if (issueIds.length === 0) return 0;
  const open = await tx
    .select({ id: issues.id, status: issues.status, identifier: issues.identifier })
    .from(issues)
    .where(and(eq(issues.companyId, input.companyId), inArray(issues.id, issueIds), notInArray(issues.status, CLOSED_ISSUE_STATUSES)));
  // Built on the transaction and given both queues, so nothing runs or publishes before the caller commits.
  const service = issueService(tx as unknown as Db);
  let cancelled = 0;
  for (const task of open) {
    const updated = await service.update(
      task.id,
      {
        status: "cancelled",
        companyGuard: input.companyId,
        actorUserId: input.actor.actorType === "user" ? input.actor.actorId : null,
      },
      tx,
      input.effects.publications,
      input.effects.postCommitActions,
    );
    if (!updated) continue;
    cancelled++;
    await logActivity(
      tx as unknown as Db,
      {
        companyId: input.companyId,
        actorType: input.actor.actorType,
        actorId: input.actor.actorId,
        action: "issue.updated",
        entityType: "issue",
        entityId: task.id,
        details: {
          identifier: task.identifier,
          status: "cancelled",
          previousStatus: task.status,
          source: "business_finance_device_setup",
          setupId: input.setup.id,
        },
      },
      input.effects.publications,
    );
  }
  return cancelled;
}

/** Revokes the setup's own key while it is still pending (an active key keeps working, §7.5 "Baştan başlat"). */
async function revokeSetupPendingKey(
  tx: FinanceTx,
  input: { companyId: string; setup: Pick<SetupRow, "id" | "deviceKeyId">; reason: BusinessSourceKeyRevokeReason; now: Date },
): Promise<void> {
  if (!input.setup.deviceKeyId) return;
  await tx
    .update(businessSourceKeys)
    .set({ state: "revoked", revokedAt: input.now, revokedReason: input.reason })
    .where(and(
      eq(businessSourceKeys.companyId, input.companyId),
      eq(businessSourceKeys.id, input.setup.deviceKeyId),
      eq(businessSourceKeys.state, "pending"),
    ));
}

/** A source left `setting_up` by a setup that ended without an active key goes back to `not_connected`. */
export async function releaseSourceAfterSetup(tx: FinanceTx, input: { companyId: string; sourceId: string; now: Date }): Promise<void> {
  const [active] = await tx
    .select({ id: businessSourceKeys.id })
    .from(businessSourceKeys)
    .where(and(
      eq(businessSourceKeys.companyId, input.companyId),
      eq(businessSourceKeys.sourceId, input.sourceId),
      eq(businessSourceKeys.state, "active"),
    ))
    .limit(1);
  if (active) return;
  await tx
    .update(businessDataSources)
    .set({ connectionStatus: "not_connected", updatedAt: input.now })
    .where(and(
      eq(businessDataSources.companyId, input.companyId),
      eq(businessDataSources.id, input.sourceId),
      eq(businessDataSources.connectionStatus, "setting_up"),
    ));
}

/** Ends an open setup with a terminal state: its pending key is revoked and its open tasks are cancelled. */
async function closeSetup(
  tx: FinanceTx,
  input: {
    companyId: string;
    setup: SetupRow;
    status: "cancelled" | "expired" | "superseded";
    keyReason: BusinessSourceKeyRevokeReason;
    actor: BusinessDeviceSetupActor;
    now: Date;
    effects: BusinessDeviceSetupEffects;
  },
): Promise<void> {
  await tx
    .update(businessDeviceSetups)
    .set({ status: input.status, finishedAt: input.now, updatedAt: input.now })
    .where(and(eq(businessDeviceSetups.companyId, input.companyId), eq(businessDeviceSetups.id, input.setup.id)));
  await revokeSetupPendingKey(tx, { companyId: input.companyId, setup: input.setup, reason: input.keyReason, now: input.now });
  await cancelSetupTasks(tx, { companyId: input.companyId, setup: input.setup, actor: input.actor, effects: input.effects });
}

/** Locks a source row `FOR UPDATE` (archived ones too); the first lock of every setup mutation (lock order). */
export async function lockSourceRow(tx: FinanceTx, companyId: string, sourceId: string): Promise<void> {
  await tx
    .select({ id: businessDataSources.id })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, sourceId)))
    .for("update");
}

/**
 * Stores `expired` on open setups past their expiry (§7.4.5: computed at read time, stored by the next mutation),
 * revokes their pending keys, cancels their open tasks and releases a source left `setting_up`. Runs in its own
 * transaction before a mutation that may then refuse (409), so the stored state survives the refusal. Scoped to one
 * setup or one source; does nothing (and opens no transaction) while no open setup has expired.
 */
export async function settleExpiredDeviceSetups(
  db: Db,
  input: { companyId: string; now: Date } & ({ setupId: string } | { sourceId: string }),
): Promise<number> {
  const scope = "setupId" in input
    ? eq(businessDeviceSetups.id, input.setupId)
    : eq(businessDeviceSetups.sourceId, input.sourceId);
  const due = await db
    .select({ id: businessDeviceSetups.id, sourceId: businessDeviceSetups.sourceId })
    .from(businessDeviceSetups)
    .where(and(
      eq(businessDeviceSetups.companyId, input.companyId),
      scope,
      inArray(businessDeviceSetups.status, EXPIRING_STATES),
      lte(businessDeviceSetups.expiresAt, input.now),
    ));
  if (due.length === 0) return 0;
  const effects = newEffects();
  const settled = await db.transaction(async (tx) => {
    for (const sourceId of new Set(due.map((row) => row.sourceId))) await lockSourceRow(tx, input.companyId, sourceId);
    const rows = await tx
      .select()
      .from(businessDeviceSetups)
      .where(and(eq(businessDeviceSetups.companyId, input.companyId), inArray(businessDeviceSetups.id, due.map((row) => row.id))))
      .for("update");
    let count = 0;
    for (const setup of rows) {
      if (!deviceSetupExpired(setup, input.now)) continue;
      await closeSetup(tx, {
        companyId: input.companyId,
        setup,
        status: "expired",
        keyReason: "setup_cancelled",
        actor: { actorType: "system", actorId: "business-finance-device" },
        now: input.now,
        effects,
      });
      await releaseSourceAfterSetup(tx, { companyId: input.companyId, sourceId: setup.sourceId, now: input.now });
      count++;
    }
    return count;
  });
  await finishSetupEffects(db, effects);
  return settled;
}

// ---------------------------------------------------------------------------
// §7.5 Disconnect
// ---------------------------------------------------------------------------

export interface DisconnectDevicePushSourceInput {
  companyId: string;
  sourceId: string;
  /**
   * `leak_suspected` when the owner disconnects because a key may have leaked (§7.5); `source_archived` when the owner
   * removes the source (fork, 2026-12-03, `archiveBusinessSource`).
   */
  reason: Extract<BusinessSourceKeyRevokeReason, "disconnected" | "leak_suspected" | "source_archived">;
  actor: BusinessDeviceSetupActor;
  now?: Date;
  /** Activity publications of the cancelled tasks; the caller publishes them after commit (rows are written either way). */
  publications?: ActivityPublication[];
  /**
   * The issue service's post-commit actions of the cancelled tasks; the caller runs them after commit with
   * `executeIssuePostCommitActions(db, actions)` (`services/issues.ts`). Left out, they are dropped.
   */
  postCommitActions?: IssuePostCommitAction[];
}

/**
 * The device half of "Bağlantıyı kes" (§7.5), inside the caller's transaction: every pending or active key of the
 * source is revoked with `reason` (the kit's next signed request gets 401 `device_key_revoked`), the open setup is
 * cancelled (an open setup already past its expiry is stored `expired` instead) together with its open tasks, and
 * the source becomes `not_connected` (`disconnected_at`, `status_code` and `last_error` cleared). Locks in the module's
 * order: the source row `FOR UPDATE` first (a concurrent device batch waits and then finds no active key), then the
 * open setups, then the keys.
 *
 * Throws 404 `not_found` for a missing or another company's source and 409 `source_wrong_mode` for a source that is
 * not `device_push`. The caller writes `business_finance.source_disconnected` with the counts returned here.
 */
export async function disconnectDevicePushSource(
  tx: FinanceTx,
  input: DisconnectDevicePushSourceInput,
): Promise<{ keysRevoked: number; setupCancelled: boolean }> {
  const now = input.now ?? new Date();
  const effects: BusinessDeviceSetupEffects = {
    publications: input.publications ?? [],
    postCommitActions: input.postCommitActions ?? [],
  };
  const [source] = await tx
    .select({ id: businessDataSources.id, mode: businessDataSources.mode })
    .from(businessDataSources)
    .where(and(eq(businessDataSources.companyId, input.companyId), eq(businessDataSources.id, input.sourceId)))
    .for("update");
  if (!source) throw financeError("not_found", "Kaynak bulunamadı");
  if (source.mode !== "device_push") {
    throw financeError("source_wrong_mode", "Bu kaynak cihazdan gönderilmiyor", { mode: source.mode });
  }

  // Setup rows before key rows (review 1a #9): the same order as cancel, restart, report, check and rotate.
  const openSetups = await tx
    .select()
    .from(businessDeviceSetups)
    .where(and(
      eq(businessDeviceSetups.companyId, input.companyId),
      eq(businessDeviceSetups.sourceId, source.id),
      inArray(businessDeviceSetups.status, OPEN_STATES),
    ))
    .for("update");

  const revoked = await tx
    .update(businessSourceKeys)
    .set({ state: "revoked", revokedAt: now, revokedReason: input.reason })
    .where(and(
      eq(businessSourceKeys.companyId, input.companyId),
      eq(businessSourceKeys.sourceId, source.id),
      inArray(businessSourceKeys.state, ["pending", "active"]),
    ))
    .returning({ id: businessSourceKeys.id });

  let setupCancelled = false;
  for (const setup of openSetups) {
    const expired = deviceSetupExpired(setup, now);
    await tx
      .update(businessDeviceSetups)
      .set({ status: expired ? "expired" : "cancelled", finishedAt: now, updatedAt: now })
      .where(and(eq(businessDeviceSetups.companyId, input.companyId), eq(businessDeviceSetups.id, setup.id)));
    if (!expired) setupCancelled = true;
    await cancelSetupTasks(tx, { companyId: input.companyId, setup, actor: input.actor, effects });
  }

  await tx
    .update(businessDataSources)
    .set({ connectionStatus: "not_connected", statusCode: null, lastError: null, disconnectedAt: now, updatedAt: now })
    .where(and(eq(businessDataSources.companyId, input.companyId), eq(businessDataSources.id, source.id)));
  return { keysRevoked: revoked.length, setupCancelled };
}

// ---------------------------------------------------------------------------
// §7.4.1–§7.4.2 Candidates and start
// ---------------------------------------------------------------------------

/**
 * The Apple guard (§7.4.1, plan §3.3 and §8.9 rule 5): a device that another non-archived `apple_ads` source of the
 * same company with a different product uses — as its `device_id` while it has an active key, or as the device of its
 * open setup — may not serve this source. Company-local, so it reveals nothing across companies.
 */
export async function appleDeviceInUse(
  executor: FinanceDbExecutor,
  input: { companyId: string; source: Pick<BusinessDataSourceRow, "id" | "service" | "projectId">; deviceId: string | null; now: Date },
): Promise<boolean> {
  if (input.source.service !== "apple_ads" || !input.deviceId) return false;
  const others = await executor
    .select({ id: businessDataSources.id, projectId: businessDataSources.projectId, deviceId: businessDataSources.deviceId })
    .from(businessDataSources)
    .where(and(
      eq(businessDataSources.companyId, input.companyId),
      eq(businessDataSources.service, "apple_ads"),
      ne(businessDataSources.id, input.source.id),
      isNull(businessDataSources.archivedAt),
    ));
  // A source whose product was removed counts as another product (the guard errs on the safe side).
  const otherProduct = others.filter((row) => row.projectId === null || row.projectId !== input.source.projectId);
  if (otherProduct.length === 0) return false;
  const viaKey = otherProduct.filter((row) => row.deviceId === input.deviceId).map((row) => row.id);
  if (viaKey.length > 0) {
    const [active] = await executor
      .select({ id: businessSourceKeys.id })
      .from(businessSourceKeys)
      .where(and(eq(businessSourceKeys.companyId, input.companyId), inArray(businessSourceKeys.sourceId, viaKey), eq(businessSourceKeys.state, "active")))
      .limit(1);
    if (active) return true;
  }
  const [viaSetup] = await executor
    .select({ id: businessDeviceSetups.id })
    .from(businessDeviceSetups)
    .where(and(
      eq(businessDeviceSetups.companyId, input.companyId),
      inArray(businessDeviceSetups.sourceId, otherProduct.map((row) => row.id)),
      eq(businessDeviceSetups.deviceId, input.deviceId),
      openDeviceSetupWhere(input.now),
    ))
    .limit(1);
  return Boolean(viaSetup);
}

/** True when the company may run work on the environment (`assertEnvironmentSelectionForCompany` without the throw). */
export async function environmentAllowedForCompany(db: Db, companyId: string, environmentId: string): Promise<boolean> {
  try {
    await assertEnvironmentSelectionForCompany(environmentService(db), companyId, environmentId);
    return true;
  } catch {
    return false;
  }
}

function deviceSourceOrThrow(source: BusinessDataSourceRow): BusinessDataSourceRow & { projectId: string } {
  if (source.mode !== "device_push") throw financeError("source_wrong_mode", "Bu kaynak cihazda kurulmaz", { mode: source.mode });
  if (!source.projectId) throw financeError("source_wrong_mode", "Kaynağın ürünü yok; cihaz kurulumu ürün ister", { reason: "product_missing" });
  return source as BusinessDataSourceRow & { projectId: string };
}

function wakeTask(
  heartbeat: IssueAssignmentWakeupDeps | null,
  input: { issue: { id: string; assigneeAgentId: string | null; status: string }; contextSource: string; ownerUserId: string },
): void {
  if (!heartbeat) {
    logger.warn({ issueId: input.issue.id }, "no heartbeat for the finance device task; the agent finds it on its next run");
    return;
  }
  void queueIssueAssignmentWakeup({
    heartbeat,
    issue: input.issue,
    reason: "issue_assigned",
    mutation: "create",
    contextSource: input.contextSource,
    requestedByActorType: "user",
    requestedByActorId: input.ownerUserId,
  });
}

export interface StartDeviceSetupInput {
  companyId: string;
  sourceId: string;
  ownerUserId: string;
  body: BusinessDeviceSetupStartBody;
  now: Date;
  heartbeat: IssueAssignmentWakeupDeps | null;
}

/**
 * `POST /sources/:id/device-setup` (§7.4.2). Checks, in order: the source is `device_push` with a product (409
 * `source_wrong_mode`); the agent exists (404) in this company (422 `link_not_in_company`) and is not terminated,
 * pending or paused (422 `agent_inactive`); it is pinned to exactly this environment (422 `agent_not_pinned`); the
 * environment is allowed and the agent's run for the product resolves to it (422 `environment_not_allowed`); the
 * Apple guard (422 `apple_device_in_use`); no open setup unless `restart` (409 `device_setup_open`).
 *
 * One transaction: a restart supersedes the open setup (its pending key `superseded`, its open tasks cancelled), the
 * setup row is inserted (`expires_at = now + 7 days`), the fixed task is created for the agent in the product project,
 * and a source that has no active connection moves to `setting_up`. Activity: `issue.created`,
 * `business_finance.device_setup_started` (and `.device_setup_superseded`). The agent is woken after commit.
 */
export async function startDeviceSetup(db: Db, input: StartDeviceSetupInput): Promise<SetupRow> {
  const { companyId, body, now } = input;
  const source = deviceSourceOrThrow(await loadBusinessSource(db, companyId, input.sourceId));
  const [agent] = await db
    .select({
      id: agents.id,
      companyId: agents.companyId,
      status: agents.status,
      adapterType: agents.adapterType,
      defaultEnvironmentId: agents.defaultEnvironmentId,
      permissions: agents.permissions,
    })
    .from(agents)
    .where(eq(agents.id, body.agentId));
  if (!agent) throw financeError("not_found", "Ajan bulunamadı");
  if (agent.companyId !== companyId) throw financeError("link_not_in_company", "Ajan bu şirkete ait değil");
  if (INACTIVE_AGENT_STATUSES.has(agent.status)) throw financeError("agent_inactive", "Ajan çalışmıyor (durdurulmuş, onay bekliyor ya da kapatılmış)");
  if (agent.defaultEnvironmentId !== body.environmentId) {
    throw financeError("agent_not_pinned", "Ajan bu ortama sabitlenmemiş; kurulum yalnız ajanın sabit ortamında çalışır");
  }
  if (!(await environmentAllowedForCompany(db, companyId, body.environmentId))) {
    throw financeError("environment_not_allowed", "Bu ortam bu şirkette kullanılamaz");
  }
  const resolved = await resolveRunEnvironment(db, { companyId, agent, projectId: source.projectId });
  if (!resolved || resolved.environment.id !== body.environmentId) {
    throw financeError("environment_not_allowed", "Ajanın bu ürün için çalışması bu ortama düşmüyor");
  }
  const device = await deviceForEnvironment(db, resolved.environment, { create: false });
  const deviceId = device?.id ?? null;
  if (await appleDeviceInUse(db, { companyId, source, deviceId, now })) {
    throw financeError("apple_device_in_use", "Bu cihaz başka bir ürünün Apple Ads kaynağına hizmet ediyor");
  }

  const setupId = randomUUID();
  const effects = newEffects();
  const { publications } = effects;
  const ownerActor: BusinessDeviceSetupActor = { actorType: "user", actorId: input.ownerUserId };
  const created = await db.transaction(async (tx) => {
    const locked = deviceSourceOrThrow(await loadBusinessSource(tx, companyId, source.id, { forUpdate: true }));
    const open = await tx
      .select()
      .from(businessDeviceSetups)
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.sourceId, locked.id), inArray(businessDeviceSetups.status, OPEN_STATES)))
      .for("update");
    for (const setup of open) {
      if (deviceSetupExpired(setup, now)) {
        await closeSetup(tx, { companyId, setup, status: "expired", keyReason: "setup_cancelled", actor: ownerActor, now, effects });
        continue;
      }
      if (!body.restart) throw financeError("device_setup_open", "Bu kaynağın açık bir kurulumu var; baştan başlatmak için yeniden başlatın", { setupId: setup.id });
      await closeSetup(tx, { companyId, setup, status: "superseded", keyReason: "superseded", actor: ownerActor, now, effects });
      await logActivity(
        tx as unknown as Db,
        {
          companyId,
          actorType: "user",
          actorId: input.ownerUserId,
          action: "business_finance.device_setup_superseded",
          entityType: "business_device_setup",
          entityId: setup.id,
          details: { setupId: setup.id, sourceId: locked.id, supersededBySetupId: setupId },
        },
        publications,
      );
    }
    const [setup] = await tx
      .insert(businessDeviceSetups)
      .values({
        id: setupId,
        companyId,
        sourceId: locked.id,
        agentId: agent.id,
        environmentId: body.environmentId,
        deviceId,
        projectId: locked.projectId,
        status: "task_queued",
        startedByUserId: input.ownerUserId,
        expiresAt: new Date(now.getTime() + BUSINESS_SETUP_EXPIRES_DAYS * DAY_MS),
        // `created_at` keeps the database default: it orders a source's setups (the latest one is shown).
      })
      .returning();
    if (!setup) throw new Error("Device setup insert returned no row");
    const texts = deviceSetupTaskTexts({ sourceKey: locked.key, setupId });
    const issue = await issueService(db).create(
      companyId,
      {
        title: texts.title,
        description: texts.description,
        status: "todo",
        projectId: locked.projectId,
        assigneeAgentId: agent.id,
        createdByUserId: input.ownerUserId,
        originKind: "business_finance_device_setup",
        originId: setupId,
      },
      tx,
    );
    const [withIssue] = await tx
      .update(businessDeviceSetups)
      .set({ issueId: issue.id })
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)))
      .returning();
    // A connected source stays connected during a re-setup; anything without an active key shows "Kuruluyor".
    const [activeKey] = await tx
      .select({ id: businessSourceKeys.id })
      .from(businessSourceKeys)
      .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.sourceId, locked.id), eq(businessSourceKeys.state, "active")))
      .limit(1);
    if (!activeKey && locked.connectionStatus !== "setting_up") {
      await tx
        .update(businessDataSources)
        .set({ connectionStatus: "setting_up", statusCode: null, lastError: null, updatedAt: now })
        .where(and(eq(businessDataSources.companyId, companyId), eq(businessDataSources.id, locked.id)));
    }
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: input.ownerUserId,
        action: "issue.created",
        entityType: "issue",
        entityId: issue.id,
        details: {
          title: issue.title,
          identifier: issue.identifier,
          status: issue.status,
          assigneeAgentId: issue.assigneeAgentId ?? null,
          source: "business_finance_device_setup",
          setupId,
        },
      },
      publications,
    );
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: input.ownerUserId,
        action: "business_finance.device_setup_started",
        entityType: "business_device_setup",
        entityId: setupId,
        details: { sourceId: locked.id, setupId, agentId: agent.id, environmentId: body.environmentId, deviceId, issueId: issue.id },
      },
      publications,
    );
    return { setup: withIssue ?? setup, issue };
  });
  await finishSetupEffects(db, effects);
  wakeTask(input.heartbeat, { issue: created.issue, contextSource: "business_finance.device_setup", ownerUserId: input.ownerUserId });
  return created.setup;
}

// ---------------------------------------------------------------------------
// §7.4.4 The owner's buttons
// ---------------------------------------------------------------------------

async function lockSetup(tx: FinanceTx, companyId: string, setupId: string): Promise<SetupRow> {
  const [setup] = await tx
    .select()
    .from(businessDeviceSetups)
    .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)))
    .for("update");
  if (!setup) throw financeError("not_found", "Kurulum bulunamadı");
  return setup;
}

/** The setup of this company (404 for a missing or another company's setup). */
export async function loadDeviceSetup(executor: FinanceDbExecutor, companyId: string, setupId: string): Promise<SetupRow> {
  const [setup] = await executor
    .select()
    .from(businessDeviceSetups)
    .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)));
  if (!setup) throw financeError("not_found", "Kurulum bulunamadı");
  return setup;
}

/** "Yaptım" (`POST /device-setups/:id/provider-done`): `keys_reported` → `provider_done` (else 409 `device_setup_wrong_state`). */
export async function confirmDeviceProviderDone(
  db: Db,
  input: { companyId: string; setupId: string; ownerUserId: string; now: Date },
): Promise<SetupRow> {
  const { companyId, setupId, now } = input;
  await loadDeviceSetup(db, companyId, setupId);
  await settleExpiredDeviceSetups(db, { companyId, setupId, now });
  const publications: ActivityPublication[] = [];
  const updated = await db.transaction(async (tx) => {
    const setup = await lockSetup(tx, companyId, setupId);
    if (setup.status !== "keys_reported") {
      throw financeError("device_setup_wrong_state", "Bu adım yalnız açık anahtar bildirildikten sonra işaretlenir", { status: setup.status });
    }
    const [row] = await tx
      .update(businessDeviceSetups)
      .set({ status: "provider_done", providerDoneAt: now, updatedAt: now })
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)))
      .returning();
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: input.ownerUserId,
        action: "business_finance.device_provider_confirmed",
        entityType: "business_device_setup",
        entityId: setupId,
        details: { setupId, sourceId: setup.sourceId },
      },
      publications,
    );
    return row ?? setup;
  });
  for (const publication of publications) publishActivity(publication);
  return updated;
}

/**
 * The setup that holds the source's live key (§7.4.4): the one naming the active key, else the one naming a pending key
 * (a key a failed re-check stopped; it comes back with a passing check), newest key first. Callers that pass
 * `forUpdate` hold the source row already (lock order).
 */
export async function deviceSetupHoldingLiveKey(
  executor: FinanceDbExecutor,
  companyId: string,
  sourceId: string,
  options: { forUpdate?: boolean } = {},
): Promise<SetupRow | null> {
  const keys = await executor
    .select({ id: businessSourceKeys.id, state: businessSourceKeys.state })
    .from(businessSourceKeys)
    .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.sourceId, sourceId), inArray(businessSourceKeys.state, ["active", "pending"])))
    .orderBy(desc(businessSourceKeys.createdAt));
  if (keys.length === 0) return null;
  const query = executor
    .select()
    .from(businessDeviceSetups)
    .where(and(
      eq(businessDeviceSetups.companyId, companyId),
      eq(businessDeviceSetups.sourceId, sourceId),
      inArray(businessDeviceSetups.deviceKeyId, keys.map((key) => key.id)),
    ));
  const setups = options.forUpdate ? await query.for("update") : await query;
  const rank = (setup: SetupRow) => {
    const index = keys.findIndex((key) => key.id === setup.deviceKeyId);
    return (keys[index]?.state === "active" ? 0 : keys.length) + index;
  };
  return setups.sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

/**
 * The setup "Tekrar kontrol et" runs on, in the caller's transaction after the source row lock: the open setup when it
 * can be checked (the owner is setting the source up again), else the setup that holds the live key. Checkable: a
 * check state (§9.5: after the keys, open or connected), not expired, an agent, and a key it names that is not revoked.
 * The chosen setup row is locked; null when no setup of the source can be checked.
 */
async function recheckTarget(tx: FinanceTx, companyId: string, sourceId: string, now: Date): Promise<SetupRow | null> {
  const open = await tx
    .select()
    .from(businessDeviceSetups)
    .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.sourceId, sourceId), inArray(businessDeviceSetups.status, OPEN_STATES)))
    .for("update");
  const held = await deviceSetupHoldingLiveKey(tx, companyId, sourceId, { forUpdate: true });
  for (const setup of [...open, ...(held ? [held] : [])]) {
    if (!(BUSINESS_DEVICE_CHECK_STATES as readonly string[]).includes(setup.status) || deviceSetupExpired(setup, now) || !setup.agentId || !setup.deviceKeyId) continue;
    const [key] = await tx
      .select({ state: businessSourceKeys.state })
      .from(businessSourceKeys)
      .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.id, setup.deviceKeyId)));
    if (key && key.state !== "revoked") return setup;
  }
  return null;
}

/**
 * "Tekrar kontrol et" (`POST /device-setups/:id/recheck`): a fixed task that runs the kit's `check` for the source key,
 * for the agent of the setup it targets. The path's setup names the source; the target is `recheckTarget` (the open
 * setup when it can be checked, else the setup that holds the live key), so a newer re-setup that waits for its keys,
 * failed, was cancelled or expired never blocks the re-check of the working connection (review 1a #6). No checkable
 * setup: 409 `device_setup_wrong_state`; an open re-check task on the target: 409 `device_recheck_open`. The answer is
 * the target's view. Lock order: the source row, then the setup rows. The agent is woken after commit.
 */
export async function requestDeviceRecheck(
  db: Db,
  input: { companyId: string; setupId: string; ownerUserId: string; now: Date; heartbeat: IssueAssignmentWakeupDeps | null },
): Promise<SetupRow> {
  const { companyId, now } = input;
  const requested = await loadDeviceSetup(db, companyId, input.setupId);
  await settleExpiredDeviceSetups(db, { companyId, sourceId: requested.sourceId, now });
  const source = await loadBusinessSource(db, companyId, requested.sourceId);
  const publications: ActivityPublication[] = [];
  const created = await db.transaction(async (tx) => {
    await lockSourceRow(tx, companyId, source.id);
    const setup = await recheckTarget(tx, companyId, source.id, now);
    if (!setup || !setup.agentId) {
      throw financeError(
        "device_setup_wrong_state",
        "Kontrol yalnız anahtarlar bildirildikten sonra, açık ya da bağlı bir kurulumda ve anahtarı iptal edilmemişken istenir",
        { status: requested.status },
      );
    }
    const setupId = setup.id;
    if (setup.recheckIssueId) {
      const [open] = await tx
        .select({ id: issues.id })
        .from(issues)
        .where(and(eq(issues.companyId, companyId), eq(issues.id, setup.recheckIssueId), notInArray(issues.status, CLOSED_ISSUE_STATUSES)));
      if (open) throw financeError("device_recheck_open", "Açık bir kontrol görevi zaten var", { issueId: open.id });
    }
    const texts = deviceRecheckTaskTexts({ sourceKey: source.key });
    const issue = await issueService(db).create(
      companyId,
      {
        title: texts.title,
        description: texts.description,
        status: "todo",
        projectId: setup.projectId ?? source.projectId,
        assigneeAgentId: setup.agentId,
        createdByUserId: input.ownerUserId,
        originKind: "business_finance_device_recheck",
        originId: setupId,
      },
      tx,
    );
    const [row] = await tx
      .update(businessDeviceSetups)
      .set({ recheckIssueId: issue.id, updatedAt: now })
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)))
      .returning();
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: input.ownerUserId,
        action: "issue.created",
        entityType: "issue",
        entityId: issue.id,
        details: {
          title: issue.title,
          identifier: issue.identifier,
          status: issue.status,
          assigneeAgentId: issue.assigneeAgentId ?? null,
          source: "business_finance_device_recheck",
          setupId,
        },
      },
      publications,
    );
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: input.ownerUserId,
        action: "business_finance.device_recheck_requested",
        entityType: "business_device_setup",
        entityId: setupId,
        details: { setupId, sourceId: setup.sourceId, issueId: issue.id, ...(setupId === requested.id ? {} : { requestedSetupId: requested.id }) },
      },
      publications,
    );
    return { setup: row ?? setup, issue };
  });
  for (const publication of publications) publishActivity(publication);
  wakeTask(input.heartbeat, { issue: created.issue, contextSource: "business_finance.device_recheck", ownerUserId: input.ownerUserId });
  return created.setup;
}

/**
 * "Kurulumu iptal et" (`POST /device-setups/:id/cancel`): an open setup that has not activated becomes `cancelled`, its
 * pending key is revoked (`setup_cancelled`), its open tasks are cancelled and a source left `setting_up` goes back to
 * `not_connected`. A closed or expired setup answers 409 `device_setup_closed`; an activated one (`active`: its key
 * works, no batch yet) 409 `device_setup_wrong_state`, because stopping a working connection is "Bağlantıyı kes"
 * (review 1a decision 3).
 */
export async function cancelDeviceSetup(
  db: Db,
  input: { companyId: string; setupId: string; ownerUserId: string; now: Date },
): Promise<SetupRow> {
  const { companyId, setupId, now } = input;
  const current = await loadDeviceSetup(db, companyId, setupId);
  await settleExpiredDeviceSetups(db, { companyId, setupId, now });
  const effects = newEffects();
  const { publications } = effects;
  const actor: BusinessDeviceSetupActor = { actorType: "user", actorId: input.ownerUserId };
  const cancelled = await db.transaction(async (tx) => {
    await lockSourceRow(tx, companyId, current.sourceId);
    const setup = await lockSetup(tx, companyId, setupId);
    if (!deviceSetupOpen(setup, now)) throw financeError("device_setup_closed", "Bu kurulum zaten kapandı", { status: setup.status });
    if (setup.status === "active") {
      throw financeError("device_setup_wrong_state", "Bu kurulumun anahtarı çalışıyor; durdurmak için bağlantıyı kesin", { status: setup.status });
    }
    await closeSetup(tx, { companyId, setup, status: "cancelled", keyReason: "setup_cancelled", actor, now, effects });
    await releaseSourceAfterSetup(tx, { companyId, sourceId: setup.sourceId, now });
    await logActivity(
      tx as unknown as Db,
      {
        companyId,
        actorType: "user",
        actorId: input.ownerUserId,
        action: "business_finance.device_setup_cancelled",
        entityType: "business_device_setup",
        entityId: setupId,
        details: { setupId, sourceId: setup.sourceId },
      },
      publications,
    );
    const [row] = await tx
      .select()
      .from(businessDeviceSetups)
      .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.id, setupId)));
    return row ?? setup;
  });
  await finishSetupEffects(db, effects);
  return cancelled;
}
