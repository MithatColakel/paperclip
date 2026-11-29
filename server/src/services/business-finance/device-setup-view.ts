/**
 * Fork (finance): what the owner sees of a device setup (doc/business-finance.md §6.2.6, §7.4.1, §7.4.4, §9.12):
 * the `BusinessDeviceSetupView` with its seven steps and the device candidates of "Cihazı seç".
 *
 * Statuses are computed at read time: a setup that has not activated reads `expired` past its expiry (§7.4.5). The
 * screen shows `displayedDeviceSetup` (the open setup, else the one holding the live key, else the newest). The view
 * names the setup task and the latest "Tekrar kontrol et" task (`recheckTask`). The run state comes
 * from the setup task's latest run and its open resource wait. Steps 3–5 carry `note: "reused"` when the device
 * already had the provider key and its ids (§9.12: reused key, passing check). `check` is the last check, a re-check
 * of a working source included (§9.5): on an activated setup a failed one shows on step 6 as a warning or, when it
 * stopped the key, as a block. The kit drift compares the report with the expected kit in Ayarlar and is a warning only. Reads only, each filtered by `company_id`; devices are
 * instance-level and only the names of devices this company's setups use are read.
 */
import { and, desc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import {
  agents,
  aiAccountHosts,
  authUsers,
  businessDeviceSetups,
  businessSourceKeys,
  environmentAvailability,
  environments,
  heartbeatRuns,
  issues,
  resourceWaitEpisodes,
  type Db,
} from "@paperclipai/db";
import {
  BUSINESS_DEVICE_BACKFILL_DAYS,
  BUSINESS_DEVICE_SCHEDULE_UTC,
  type BusinessDeviceAvailability,
  type BusinessDeviceCandidate,
  type BusinessDeviceCandidateBlockedReason,
  type BusinessDeviceCandidatesResponse,
  type BusinessDeviceSetupState,
  type BusinessDeviceSetupStep,
  type BusinessDeviceSetupView,
  type BusinessDeviceStepNote,
  type BusinessDeviceStepState,
  type BusinessSourceKeyState,
} from "@paperclipai/shared";
import { devicesForEnvironments } from "../execution-devices.js";
import type { BusinessFinanceSettingsRow } from "./access.js";
import type { BusinessDeviceCheckRecord } from "./device-channel.js";
import {
  appleDeviceInUse,
  deviceConfigureCommand,
  deviceSetupHoldingLiveKey,
  effectiveDeviceSetupStatus,
  openDeviceSetupWhere,
  type BusinessDeviceSetupRow,
} from "./device-setup.js";
import type { BusinessDataSourceRow, FinanceDbExecutor } from "./sources.js";

type StepRow = BusinessDeviceSetupView["steps"][number];
const CLOSED_WITHOUT_SUCCESS: ReadonlySet<string> = new Set(["failed", "cancelled", "expired", "superseded"]);
const INACTIVE_AGENT_STATUSES: ReadonlySet<string> = new Set(["terminated", "pending_approval", "paused"]);
const FAILED_RUN_STATUSES: ReadonlySet<string> = new Set(["failed", "timed_out", "cancelled", "interrupted", "error"]);

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function checkRecord(value: unknown): BusinessDeviceCheckRecord | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Partial<BusinessDeviceCheckRecord>;
  if (typeof record.at !== "string" || typeof record.passed !== "boolean") return null;
  return record as BusinessDeviceCheckRecord;
}

export interface DeviceSetupStepInput {
  status: string;
  createdAt: Date;
  keysReportedAt: Date | null;
  providerDoneAt: Date | null;
  lastCheckAt: Date | null;
  lastCheckCode: string | null;
  connectedAt: Date | null;
  providerKeyReused: boolean;
  failureCode: string | null;
  /** The state of the setup's device key; left out, an activated setup reads as having a working key. */
  keyState?: BusinessSourceKeyState | null;
}

/**
 * The seven steps of the screen (§7.4.4) from the setup's state. A closed setup that did not connect shows its
 * current step as `blocked` (detail: the closing status or the kit's failure code); a failed check blocks step 6
 * (detail: the code). On an activated setup (`active`, `connected`) a failed re-check (§9.5) either only warns — the
 * key still works (`read_failed`): step 6 stays done with the code as `detail` — or stopped the key (back to
 * pending): step 6 is blocked with the code and step 7 waits for a passing check. With a reused provider key and a
 * passing (or activating) check, steps 3–5 are done with `note: "reused"`.
 */
export function deviceSetupSteps(input: DeviceSetupStepInput): StepRow[] {
  const status = input.status;
  const keysReported = input.keysReportedAt !== null;
  const checkRan = input.lastCheckAt !== null;
  const lastCheckPassed = checkRan && input.lastCheckCode === null;
  const activated = status === "active" || status === "connected";
  const stopped = activated && input.keyState === "pending";
  const warning = activated && !stopped && checkRan ? input.lastCheckCode : null;
  const reused = input.providerKeyReused && (lastCheckPassed || activated);
  const reusedNote: BusinessDeviceStepNote | null = reused ? "reused" : null;
  const step = (key: BusinessDeviceSetupStep, state: BusinessDeviceStepState, at: Date | null = null, detail: string | null = null, note: BusinessDeviceStepNote | null = null): StepRow => ({
    key, state, at: iso(at), detail, note,
  });

  const steps: StepRow[] = [
    step("choose_device", "done", input.createdAt),
    keysReported
      ? step("device_setup", "done", input.keysReportedAt)
      : status === "failed"
        ? step("device_setup", "blocked", null, input.failureCode ?? "failed")
        : step("device_setup", "current"),
    keysReported ? step("public_key", "done", input.keysReportedAt, null, reusedNote) : step("public_key", "waiting"),
    reused
      ? step("provider_user", "done", null, null, "reused")
      : input.providerDoneAt || checkRan
        ? step("provider_user", "done", input.providerDoneAt)
        : keysReported ? step("provider_user", "current") : step("provider_user", "waiting"),
    reused
      ? step("device_ids", "done", null, null, "reused")
      : checkRan
        ? step("device_ids", "done", input.lastCheckAt)
        : status === "provider_done" ? step("device_ids", "current") : step("device_ids", "waiting"),
    activated
      ? stopped
        ? step("check", "blocked", input.lastCheckAt, input.lastCheckCode)
        : step("check", "done", input.lastCheckAt, warning)
      : status === "check_failed"
        ? step("check", "blocked", input.lastCheckAt, input.lastCheckCode)
        : step("check", "waiting"),
    stopped
      ? step("schedule", "waiting")
      : status === "connected"
        ? step("schedule", "done", input.connectedAt)
        : status === "active" ? step("schedule", "current") : step("schedule", "waiting"),
  ];

  if (CLOSED_WITHOUT_SUCCESS.has(status) && status !== "failed") {
    const open = steps.find((row) => row.state === "current" || row.state === "blocked") ?? steps.find((row) => row.state === "waiting");
    if (open) {
      open.state = "blocked";
      open.detail = status;
    }
  }
  return steps;
}

/** The kit drift warning (§9.3, phase0-facts item 3): null until the kit reported and Ayarlar names an expected kit. */
export function deviceKitDrift(
  kit: { version: string; sha256: string } | null | undefined,
  settings: Pick<BusinessFinanceSettingsRow, "deviceKitVersion" | "deviceKitSha256"> | null | undefined,
): BusinessDeviceSetupView["kitDrift"] {
  const expectedVersion = settings?.deviceKitVersion ?? null;
  const expectedSha256 = settings?.deviceKitSha256 ? settings.deviceKitSha256.toLowerCase() : null;
  if (!kit || (expectedVersion === null && expectedSha256 === null)) return null;
  const reportedSha256 = kit.sha256.toLowerCase();
  return {
    expectedVersion,
    expectedSha256,
    reportedVersion: kit.version,
    reportedSha256,
    matches: (expectedVersion === null || expectedVersion === kit.version) && (expectedSha256 === null || expectedSha256 === reportedSha256),
  };
}

/** The newest setup of a source, by insertion time (open or closed). */
export async function latestDeviceSetup(executor: FinanceDbExecutor, companyId: string, sourceId: string): Promise<BusinessDeviceSetupRow | null> {
  const [setup] = await executor
    .select()
    .from(businessDeviceSetups)
    .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.sourceId, sourceId)))
    .orderBy(desc(businessDeviceSetups.createdAt), desc(businessDeviceSetups.updatedAt))
    .limit(1);
  return setup ?? null;
}

/**
 * The setup the owner's screen shows for a source (`GET /sources/:id/setup`, review 1a #6): the open setup, else the
 * setup that holds the live key (`deviceSetupHoldingLiveKey`: the active key, else one a failed re-check stopped), else
 * the newest one (closed; its note says why). A newer re-setup that was cancelled, failed or expired never hides the
 * connection that still works.
 */
export async function displayedDeviceSetup(
  executor: FinanceDbExecutor,
  companyId: string,
  sourceId: string,
  now: Date,
): Promise<BusinessDeviceSetupRow | null> {
  const [open] = await executor
    .select()
    .from(businessDeviceSetups)
    .where(and(eq(businessDeviceSetups.companyId, companyId), eq(businessDeviceSetups.sourceId, sourceId), openDeviceSetupWhere(now)))
    .orderBy(desc(businessDeviceSetups.createdAt))
    .limit(1);
  return open ?? (await deviceSetupHoldingLiveKey(executor, companyId, sourceId)) ?? latestDeviceSetup(executor, companyId, sourceId);
}

function runState(status: string | null): BusinessDeviceSetupView["run"]["state"] {
  if (!status) return null;
  if (status === "queued" || status === "running" || status === "succeeded") return status;
  if (FAILED_RUN_STATUSES.has(status)) return "failed";
  return null;
}

export interface DeviceSetupViewContext {
  now: Date;
  /** For the kit drift; null reads as "no expected kit". */
  settings: Pick<BusinessFinanceSettingsRow, "deviceKitVersion" | "deviceKitSha256"> | null;
  /** The source's key, for the configure command. */
  sourceKey: string;
}

/** `BusinessDeviceSetupView` (§6.2.6) of one setup of the company. */
export async function buildDeviceSetupView(
  executor: FinanceDbExecutor,
  companyId: string,
  setup: BusinessDeviceSetupRow,
  context: DeviceSetupViewContext,
): Promise<BusinessDeviceSetupView> {
  const [agent] = setup.agentId
    ? await executor.select({ id: agents.id, name: agents.name }).from(agents).where(and(eq(agents.companyId, companyId), eq(agents.id, setup.agentId)))
    : [];
  const [environment] = setup.environmentId
    ? await executor.select({ id: environments.id, name: environments.name, companyId: environments.companyId }).from(environments).where(eq(environments.id, setup.environmentId))
    : [];
  const [device] = setup.deviceId
    ? await executor.select({ id: aiAccountHosts.id, name: aiAccountHosts.name }).from(aiAccountHosts).where(eq(aiAccountHosts.id, setup.deviceId))
    : [];
  // The setup task and the latest "Tekrar kontrol et" task (D8), each with what the screen links by.
  const taskIds = [setup.issueId, setup.recheckIssueId].filter((id): id is string => Boolean(id));
  const taskRows = taskIds.length > 0
    ? await executor
      .select({ id: issues.id, identifier: issues.identifier, status: issues.status })
      .from(issues)
      .where(and(eq(issues.companyId, companyId), inArray(issues.id, taskIds)))
    : [];
  const taskRef = (issueId: string | null): BusinessDeviceSetupView["task"] => {
    const row = issueId ? taskRows.find((entry) => entry.id === issueId) : undefined;
    return row ? { issueId: row.id, identifier: row.identifier ?? "", status: row.status } : null;
  };
  const [key] = setup.deviceKeyId
    ? await executor
      .select({ id: businessSourceKeys.id, fingerprint: businessSourceKeys.fingerprint, state: businessSourceKeys.state, createdAt: businessSourceKeys.createdAt })
      .from(businessSourceKeys)
      .where(and(eq(businessSourceKeys.companyId, companyId), eq(businessSourceKeys.id, setup.deviceKeyId)))
    : [];
  const [starter] = await executor.select({ name: authUsers.name }).from(authUsers).where(eq(authUsers.id, setup.startedByUserId));

  // The run the screen follows: the open re-check task's, else the setup task's.
  const runIssueId = setup.recheckIssueId ?? setup.issueId;
  let run: BusinessDeviceSetupView["run"] = { state: null, waitReason: null };
  if (runIssueId) {
    const [latest] = await executor
      .select({ status: heartbeatRuns.status })
      .from(heartbeatRuns)
      .where(and(eq(heartbeatRuns.companyId, companyId), eq(heartbeatRuns.issueId, runIssueId)))
      .orderBy(desc(heartbeatRuns.createdAt))
      .limit(1);
    const [wait] = await executor
      .select({ reason: resourceWaitEpisodes.reason })
      .from(resourceWaitEpisodes)
      .where(and(eq(resourceWaitEpisodes.companyId, companyId), eq(resourceWaitEpisodes.issueId, runIssueId), isNull(resourceWaitEpisodes.resolvedAt)))
      .limit(1);
    run = wait ? { state: "waiting", waitReason: wait.reason } : { state: runState(latest?.status ?? null), waitReason: null };
  }

  const status = effectiveDeviceSetupStatus(setup, context.now) as BusinessDeviceSetupState;
  const lastCheck = checkRecord(setup.lastCheck);
  return {
    id: setup.id,
    status,
    startedAt: setup.createdAt.toISOString(),
    startedByName: starter?.name ?? "Sahip",
    expiresAt: setup.expiresAt.toISOString(),
    agent: agent ? { id: agent.id, name: agent.name } : null,
    environment: environment && (environment.companyId === null || environment.companyId === companyId)
      ? { id: environment.id, name: environment.name }
      : null,
    device: device ? { id: device.id, name: device.name } : null,
    task: taskRef(setup.issueId),
    recheckTask: taskRef(setup.recheckIssueId),
    run,
    providerKey: setup.providerPublicKeyPem && setup.providerKeyFingerprint
      ? { publicKeyPem: setup.providerPublicKeyPem, fingerprint: setup.providerKeyFingerprint, reused: Boolean(setup.providerKeyReused) }
      : null,
    deviceKey: key ? { keyId: key.id, fingerprint: key.fingerprint, state: key.state as BusinessSourceKeyState } : null,
    check: lastCheck
      ? {
        at: lastCheck.at,
        passed: lastCheck.passed,
        code: lastCheck.code ?? null,
        roles: Array.isArray(lastCheck.roles) ? lastCheck.roles : [],
        accountCount: lastCheck.accountCount,
        readOk: lastCheck.readOk,
        campaignsSeen: lastCheck.campaignsSeen,
        currency: lastCheck.currency ?? null,
        timeZone: lastCheck.timeZone ?? null,
        credentialExpiresAt: lastCheck.credentialExpiresAt ?? null,
      }
      : null,
    failureCode: setup.failureCode,
    configureCommand: deviceConfigureCommand(context.sourceKey),
    schedule: { utcTime: BUSINESS_DEVICE_SCHEDULE_UTC },
    backfillDays: BUSINESS_DEVICE_BACKFILL_DAYS,
    kitDrift: deviceKitDrift(setup.kit, context.settings),
    steps: deviceSetupSteps({
      status,
      createdAt: setup.createdAt,
      keysReportedAt: setup.deviceKeyId ? (key?.createdAt ?? setup.updatedAt) : null,
      providerDoneAt: setup.providerDoneAt,
      lastCheckAt: setup.lastCheckAt,
      lastCheckCode: setup.lastCheckCode,
      connectedAt: setup.connectedAt,
      providerKeyReused: Boolean(setup.providerKeyReused),
      failureCode: setup.failureCode,
      keyState: key ? (key.state as BusinessSourceKeyState) : null,
    }),
  };
}

/**
 * `GET /sources/:id/device-candidates` (§7.4.1): every (agent, environment) pair of the company where the agent is
 * pinned (`agents.default_environment_id`), with the device the environment resolves to (no device is created), its
 * availability (`environment_availability`; no row means available) and why a pair cannot be chosen: the agent is
 * paused or waits for approval (`agent_inactive`), the environment is archived, another company's or the probe-only
 * fake provider (`environment_not_allowed`), or the Apple guard (`apple_device_in_use`). Terminated agents are left out.
 */
export async function listDeviceCandidates(
  db: Db,
  input: { companyId: string; source: BusinessDataSourceRow; now: Date },
): Promise<BusinessDeviceCandidatesResponse> {
  const { companyId, source, now } = input;
  const pinned = await db
    .select({ id: agents.id, name: agents.name, status: agents.status, environmentId: agents.defaultEnvironmentId })
    .from(agents)
    .where(and(eq(agents.companyId, companyId), isNotNull(agents.defaultEnvironmentId), ne(agents.status, "terminated")));
  if (pinned.length === 0) return { candidates: [] };
  const environmentIds = [...new Set(pinned.map((agent) => agent.environmentId as string))];
  const environmentRows = await db.select().from(environments).where(inArray(environments.id, environmentIds));
  const byId = new Map(environmentRows.map((row) => [row.id, row]));
  const devices = await devicesForEnvironments(db, environmentRows, { create: false });
  const availability = await db
    .select({ environmentId: environmentAvailability.environmentId, state: environmentAvailability.state, message: environmentAvailability.message })
    .from(environmentAvailability)
    .where(inArray(environmentAvailability.environmentId, environmentIds));
  const availabilityById = new Map(availability.map((row) => [row.environmentId, row]));
  const appleBlocked = new Map<string, boolean>();

  const candidates: BusinessDeviceCandidate[] = [];
  for (const agent of pinned) {
    const environment = byId.get(agent.environmentId as string);
    if (!environment) continue;
    const config = environment.config && typeof environment.config === "object" ? environment.config : {};
    const environmentAllowed = environment.status !== "archived"
      && (environment.companyId === null || environment.companyId === companyId)
      && !(environment.driver === "sandbox" && config.provider === "fake");
    const device = devices.get(environment.id) ?? null;
    let blockedReason: BusinessDeviceCandidateBlockedReason | null = null;
    if (INACTIVE_AGENT_STATUSES.has(agent.status)) blockedReason = "agent_inactive";
    else if (!environmentAllowed) blockedReason = "environment_not_allowed";
    else if (device) {
      if (!appleBlocked.has(device.id)) appleBlocked.set(device.id, await appleDeviceInUse(db, { companyId, source, deviceId: device.id, now }));
      if (appleBlocked.get(device.id)) blockedReason = "apple_device_in_use";
    }
    const row = availabilityById.get(environment.id);
    candidates.push({
      agentId: agent.id,
      agentName: agent.name,
      environmentId: environment.id,
      environmentName: environment.name,
      deviceId: device?.id ?? null,
      deviceName: device?.name ?? null,
      availability: (row?.state ?? "available") as BusinessDeviceAvailability,
      availabilityMessage: row?.message ?? null,
      allowed: blockedReason === null,
      blockedReason,
    });
  }
  candidates.sort((a, b) => a.agentName.localeCompare(b.agentName, "tr") || a.environmentName.localeCompare(b.environmentName, "tr"));
  return { candidates };
}
