import { eq } from "drizzle-orm";
import { type Db, aiAccountHosts, aiAccounts } from "@paperclipai/db";
import { AI_ACCOUNT_ENV_KEY, type AiAccountWaitReason } from "@paperclipai/shared";
import type { AdapterExecutionTarget } from "@paperclipai/adapter-utils/execution-target";
import { localEncryptedProvider } from "../secrets/local-encrypted-provider.js";
import type { StoredSecretVersionMaterial } from "../secrets/types.js";
import { credentialRefForAccount } from "./ai-account-credentials.js";
import {
  capOf,
  runningPoolAccountsOnDevice,
  wouldExceedDeviceCap,
  type DeviceEnvironmentRef,
} from "./execution-devices.js";
import {
  findRoutingConflict,
  isRoutingCheckUnavailable,
  poolCredentialEnv,
  previewCredentialPlan,
  type RunAccountBinding,
} from "./heartbeat-ai-accounts.js";

/**
 * Fork: the first-run check of an agent that is bound to a Claude pool account
 * (doc/connections/AI-CONNECTIONS.md, "First-run check of a pool-bound agent").
 *
 * A new or resumed agent must pass a "hello" check before it becomes `ready`
 * (`agent-harness-verification.ts`). A run of a pool-bound agent gets its
 * account's credential from the pool, but the check did not: it ran with
 * whatever the environment or the device had, failed with "Authentication
 * failed", and was retried for as long as the agent stayed in `verifying`.
 * Here the check takes the same account a run would take, under the same rules:
 *
 * - only the bound account (product rule P7: nothing here chooses, rotates or
 *   falls back to another account or to the device's own login);
 * - the plan rows of spec 4.2, as a dry run: an account that is limited, signed
 *   out, withdrawn, reserved elsewhere, whose owner left the company, or that
 *   the device does not accept makes the check fail with a fixed reason, with
 *   no probe and no credential read;
 * - the device's running-account cap (spec 4.3), read without a run slot: a
 *   check is not a run, so it holds no slot while it runs;
 * - the routing guard of spec 4.4 (`findRoutingConflict`): no routing override
 *   in the env layers, the arguments or the project's Claude settings;
 * - the credential is decrypted last and goes nowhere but the probe's env
 *   (`poolCredentialEnv`, the same env a pool run gets).
 *
 * The check changes nothing on the account: it claims no probe, records no
 * strike, and marks nothing signed out or limited. Runs keep doing that.
 */

/** The fixed reasons a pool-bound agent's check can fail with (`modules/agent-lifecycle/application/failure.ts`). */
export type PoolAccountProbeFailureCode =
  | "harness_ai_account_unavailable"
  | "harness_ai_account_limited"
  | "harness_ai_account_signed_out"
  | "harness_ai_account_auth_failed"
  | "harness_ai_account_probe_failed"
  | "harness_ai_account_routing"
  | "test_environment_unavailable";

/** A lifecycle failure with a fixed code. The message is fixed too: nothing about the account leaves this boundary. */
export function poolAccountProbeFailure(code: PoolAccountProbeFailureCode): Error & { code: PoolAccountProbeFailureCode } {
  return Object.assign(new Error("The agent's Claude account cannot serve the execution check"), { code });
}

function waitFailureCode(reason: AiAccountWaitReason | null | undefined): PoolAccountProbeFailureCode {
  if (reason === "usage_limit" || reason === "credit_balance") return "harness_ai_account_limited";
  if (reason === "signed_out") return "harness_ai_account_signed_out";
  return "harness_ai_account_unavailable";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export interface PlanPoolAccountProbeInput {
  agent: { id: string; companyId: string; name: string; adapterType: string };
  /** `readBinding`'s answer for the agent; its source is `pool`. */
  binding: Pick<RunAccountBinding, "source" | "accountId" | "persisted">;
  /** The environment the check runs in; null maps to no device, as it does for a run. */
  environment: DeviceEnvironmentRef | null;
  /** The resolved adapter config the probe will run with. */
  config: Record<string, unknown>;
  /** The raw env layers behind that config (the environment's and the agent's); a secret reference counts as set. */
  envLayers?: ReadonlyArray<unknown>;
  now?: Date;
}

/** The account a check may use. Carries no credential material. */
export interface PoolAccountProbePlan {
  accountId: string;
}

/**
 * Everything that needs only the database, so it runs before the check
 * reaches its execution target (a sandbox target is leased for a check, and a
 * check that cannot use its account should not lease a device first): the plan
 * rows as a dry run, the device's running-account cap, and the routing guard
 * on the env layers. Throws a `poolAccountProbeFailure`.
 */
export async function planPoolAccountProbe(db: Db, input: PlanPoolAccountProbeInput): Promise<PoolAccountProbePlan> {
  // Rows 1–10 of spec 4.2 as a dry run: no device is created, no probe is claimed, nothing waits.
  const preview = await previewCredentialPlan(db, {
    agent: input.agent,
    environment: input.environment,
    binding: input.binding,
    now: input.now,
  });
  if (preview.outcome !== "use") {
    throw poolAccountProbeFailure(preview.outcome === "wait" ? waitFailureCode(preview.reason) : "harness_ai_account_unavailable");
  }

  // Spec 4.3 without a slot: a new account must not exceed the device's running set.
  if (preview.deviceId) {
    const [device] = await db.select().from(aiAccountHosts).where(eq(aiAccountHosts.id, preview.deviceId));
    if (device) {
      const running = await runningPoolAccountsOnDevice(db, device.id);
      if (wouldExceedDeviceCap({ cap: capOf(device), inUse: running, accountId: preview.accountId })) {
        throw poolAccountProbeFailure("harness_ai_account_unavailable");
      }
    }
  }

  // Spec 4.4, the env layers: nothing may route the credential away from Anthropic.
  const conflict = await findRoutingConflict({
    scanId: `lifecycle-${input.agent.id}`,
    config: input.config,
    envLayers: input.envLayers,
    checkProjectSettings: false,
  });
  if (conflict) throw poolAccountProbeFailure("harness_ai_account_routing");
  return { accountId: preview.accountId };
}

export interface PreparePoolAccountProbeInput extends PlanPoolAccountProbeInput {
  /** `planPoolAccountProbe`'s answer; planned here when the caller did not plan earlier. */
  plan?: PoolAccountProbePlan;
  /** The check's execution target; a remote one is scanned on the target. */
  target?: AdapterExecutionTarget | null;
  /** Test seam. Defaults to the local encrypted provider, as a run uses. */
  decryptCredential?: (material: Record<string, unknown>) => Promise<string>;
}

/**
 * The config a pool-bound agent's check runs with: the caller's config with the
 * account's credential in its env. Throws a `poolAccountProbeFailure` when the
 * account cannot serve the check now; the caller's lifecycle step then fails
 * with that fixed reason and backs off.
 */
export async function preparePoolAccountProbe(db: Db, input: PreparePoolAccountProbeInput): Promise<Record<string, unknown>> {
  const plan = input.plan ?? await planPoolAccountProbe(db, input);

  // Spec 4.4, the arguments and the project's Claude settings, on the target
  // for a remote one. A remote scan that could not run means the device is
  // unreachable, not a conflict.
  let conflict: Awaited<ReturnType<typeof findRoutingConflict>>;
  try {
    conflict = await findRoutingConflict({
      scanId: `lifecycle-${input.agent.id}`,
      config: input.config,
      target: input.target ?? null,
      checkEnv: false,
    });
  } catch (error) {
    if (isRoutingCheckUnavailable(error)) throw poolAccountProbeFailure("test_environment_unavailable");
    throw error;
  }
  if (conflict) throw poolAccountProbeFailure("harness_ai_account_routing");

  // The credential is read last, after every check that needs no secret passed.
  const [account] = await db.select().from(aiAccounts).where(eq(aiAccounts.id, plan.accountId));
  if (!account) throw poolAccountProbeFailure("harness_ai_account_unavailable");
  const decrypt = input.decryptCredential
    ?? ((material: Record<string, unknown>) =>
      localEncryptedProvider.resolveVersion({ material: material as StoredSecretVersionMaterial, externalRef: null }));
  const value = await decrypt(account.credentialMaterial);
  return {
    ...input.config,
    env: poolCredentialEnv(asRecord(input.config.env), {
      envKey: AI_ACCOUNT_ENV_KEY[account.credentialType],
      value,
      credentialRef: credentialRefForAccount(account.id),
    }),
  };
}
