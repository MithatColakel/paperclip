// Fork: the first-run check of an agent that is bound to a Claude pool account
// (`services/pool-account-probe.ts`, wired into `services/agent-harness-verification.ts`).
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdapterEnvironmentTestContext, AdapterEnvironmentTestResult } from "@paperclipai/adapter-utils";
import {
  agents,
  aiAccountAgentBindings,
  aiAccountHosts,
  aiAccounts,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  environments,
  heartbeatRuns,
} from "@paperclipai/db";
import { AI_CREDENTIAL_REF_ENV_KEY, POOL_RUN_REMOVED_ENV_KEYS } from "@paperclipai/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

// Remote project-settings scans never leave this test: the target process runner is stubbed.
const remoteStub = vi.hoisted(() => ({
  calls: [] as Array<{ args: string[] }>,
  exitCode: 0 as number,
  throws: null as unknown,
}));
vi.mock("@paperclipai/adapter-utils/execution-target", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@paperclipai/adapter-utils/execution-target")>();
  return {
    ...actual,
    runAdapterExecutionTargetProcess: async (_runId: string, _target: unknown, _command: string, args: string[]) => {
      remoteStub.calls.push({ args });
      if (remoteStub.throws) throw remoteStub.throws;
      return { exitCode: remoteStub.exitCode, signal: null, timedOut: false, stdout: "", stderr: "" };
    },
  };
});

// The adapter's own Test is stubbed: these cases are about what the check hands to it.
const adapterStub = vi.hoisted(() => ({
  calls: [] as AdapterEnvironmentTestContext[],
  result: null as AdapterEnvironmentTestResult | null,
}));
vi.mock("../adapters/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../adapters/index.js")>();
  return {
    ...actual,
    requireServerAdapter: (type: string) => {
      const adapter = actual.requireServerAdapter(type);
      if (type !== "claude_local") return adapter;
      return {
        ...adapter,
        testEnvironment: async (context: AdapterEnvironmentTestContext) => {
          adapterStub.calls.push(context);
          return adapterStub.result!;
        },
      };
    },
  };
});

import { localEncryptedProvider } from "../secrets/local-encrypted-provider.js";
import { credentialRefForAccount } from "../services/ai-account-credentials.js";
import { agentHarnessVerificationService } from "../services/agent-harness-verification.js";
import { deviceForEnvironment, insertRunSlot } from "../services/execution-devices.js";
import { readBinding } from "../services/heartbeat-ai-accounts.js";
import { preparePoolAccountProbe } from "../services/pool-account-probe.js";
import { lifecycleFailureCode, lifecycleFailureMessage } from "../modules/agent-lifecycle/application/failure.js";

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

type AgentRow = typeof agents.$inferSelect;
type EnvironmentRow = typeof environments.$inferSelect;

const HOUR = 60 * 60 * 1000;
const TEST_MASTER_KEY = "ab".repeat(32);
const helloPassed = (): AdapterEnvironmentTestResult => ({
  adapterType: "claude_local", status: "pass", testedAt: new Date().toISOString(),
  checks: [{ code: "claude_hello_probe_passed", level: "info", message: "Claude hello probe succeeded." }],
});
const helloAuthRequired = (): AdapterEnvironmentTestResult => ({
  adapterType: "claude_local", status: "warn", testedAt: new Date().toISOString(),
  checks: [{ code: "claude_hello_probe_auth_required", level: "warn", message: "Claude CLI is installed, but login is required." }],
});

describeEmbeddedPostgres("pool account first-run check (database)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let localEnvironment: EnvironmentRow;
  let previousMasterKey: string | undefined;
  let workDir: string;

  beforeAll(async () => {
    previousMasterKey = process.env.PAPERCLIP_SECRETS_MASTER_KEY;
    process.env.PAPERCLIP_SECRETS_MASTER_KEY = TEST_MASTER_KEY;
    database = await startEmbeddedPostgresTestDatabase("paperclip-pool-account-probe-");
    db = createDb(database.connectionString);
    // A directory outside the home directory, so a local settings walk never reads this machine's own Claude settings.
    workDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-pool-probe-"));
    await mkdir(path.join(workDir, "project"), { recursive: true });
  }, 120_000);

  afterAll(async () => {
    if (previousMasterKey === undefined) delete process.env.PAPERCLIP_SECRETS_MASTER_KEY;
    else process.env.PAPERCLIP_SECRETS_MASTER_KEY = previousMasterKey;
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    await db?.execute(sql`checkpoint`).catch(() => undefined);
    await database?.cleanup();
  });

  beforeEach(async () => {
    remoteStub.calls = [];
    remoteStub.exitCode = 0;
    remoteStub.throws = null;
    adapterStub.calls = [];
    adapterStub.result = helloPassed();
    await db.execute(sql`truncate table companies, plugins, ai_account_hosts, ai_accounts, environments, "user" cascade`);
    [localEnvironment] = await db.insert(environments).values({ name: "Local", driver: "local" }).returning();
  });

  const tag = () => randomUUID().slice(0, 8);
  const cwd = () => path.join(workDir, "project");
  const sshTarget = { kind: "remote", transport: "ssh", remoteCwd: "/srv/work" } as never;

  async function company() {
    const id = randomUUID();
    await db.insert(companies).values({ id, name: `Company ${tag()}`, issuePrefix: `P${id.replaceAll("-", "").slice(0, 7).toUpperCase()}` });
    return id;
  }

  async function member(companyId: string, userId = `user-${tag()}`) {
    const now = new Date();
    await db.insert(authUsers).values({ id: userId, name: userId, email: `${userId}@example.com`, emailVerified: true, createdAt: now, updatedAt: now }).onConflictDoNothing();
    await db.insert(companyMemberships).values({ companyId, principalId: userId, principalType: "user", status: "active", membershipRole: "member" });
    return userId;
  }

  async function agent(companyId: string, overrides: Partial<typeof agents.$inferInsert> = {}): Promise<AgentRow> {
    const [row] = await db.insert(agents).values({
      companyId,
      name: `Agent ${tag()}`,
      adapterType: "claude_local",
      status: "paused",
      lifecycleState: "verifying",
      lifecycleOperation: { id: randomUUID(), hostComplete: false, completedPluginIds: [], attempts: 1 },
      adapterConfig: { engine: "cli", cwd: cwd(), env: { KEEP: { type: "plain", value: "1" } } },
      runtimeConfig: { heartbeat: { wakeOnDemand: true, maxConcurrentRuns: 1 } },
      ...overrides,
    }).returning();
    return row!;
  }

  async function account(ownerUserId: string, overrides: Partial<typeof aiAccounts.$inferInsert> = {}, value = `sk-ant-oat01-${tag()}${tag()}`) {
    const prepared = await localEncryptedProvider.createSecret({ value });
    const [row] = await db.insert(aiAccounts).values({
      credentialType: "subscription",
      label: `Max ${tag()}`,
      ownerUserId,
      createdByUserId: ownerUserId,
      credentialMaterial: prepared.material as Record<string, unknown>,
      credentialFingerprint: randomUUID(),
      ...overrides,
    }).returning();
    return { row: row!, value };
  }

  async function bind(agentRow: AgentRow, accountId: string | null, mode: "pool_account" | "device_login" = "pool_account") {
    await db.insert(aiAccountAgentBindings).values({ agentId: agentRow.id, companyId: agentRow.companyId, mode, accountId })
      .onConflictDoUpdate({ target: aiAccountAgentBindings.agentId, set: { mode, accountId, updatedAt: new Date() } });
  }

  async function sshEnvironment(): Promise<EnvironmentRow> {
    const [row] = await db.insert(environments).values({
      name: `ssh ${tag()}`, driver: "ssh", config: { host: `runner-${tag()}.invalid`, port: 22, username: "runner" },
    }).returning();
    return row!;
  }

  async function fixture(input: { env?: EnvironmentRow; accountOverrides?: Partial<typeof aiAccounts.$inferInsert>; agentOverrides?: Partial<typeof agents.$inferInsert> } = {}) {
    const companyId = await company();
    const ownerId = await member(companyId);
    const pool = await account(ownerId, input.accountOverrides);
    const env = input.env ?? localEnvironment;
    const worker = await agent(companyId, { defaultEnvironmentId: env.id, ...input.agentOverrides });
    await bind(worker, pool.row.id);
    return { companyId, ownerId, pool, env, worker };
  }

  function prepare(worker: AgentRow, env: EnvironmentRow | null, extra: Partial<Parameters<typeof preparePoolAccountProbe>[1]> = {}) {
    return readBinding(db, { agent: worker }).then((binding) => preparePoolAccountProbe(db, {
      agent: worker,
      binding,
      environment: env,
      config: { engine: "cli", cwd: cwd(), env: { KEEP: "1" } },
      envLayers: [worker.adapterConfig.env, env?.envVars],
      target: env?.driver === "ssh" ? sshTarget : null,
      ...extra,
    }));
  }

  async function failureCode(promise: Promise<unknown>) {
    const error = await promise.then(() => null, (thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(Error);
    // Fixed text only: nothing about the account leaves the boundary.
    expect((error as Error).message).toBe("The agent's Claude account cannot serve the execution check");
    return (error as { code?: string }).code;
  }

  // -------------------------------------------------------------------------
  // preparePoolAccountProbe
  // -------------------------------------------------------------------------

  describe("preparePoolAccountProbe", () => {
    it("puts the bound account's credential and marker into the probe env, as a pool run gets them", async () => {
      const { worker, pool } = await fixture();
      const base = {
        engine: "cli", cwd: cwd(),
        env: {
          KEEP: "1",
          ANTHROPIC_API_KEY: "inherited-key",
          CLAUDE_CODE_OAUTH_TOKEN: "stale-environment-token",
          [POOL_RUN_REMOVED_ENV_KEYS[0]!]: "/somewhere",
        },
      };

      const config = await prepare(worker, localEnvironment, { config: base });

      const env = config.env as Record<string, unknown>;
      expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe(pool.value);
      expect(env.ANTHROPIC_API_KEY).toBe("");
      expect(env.ANTHROPIC_AUTH_TOKEN).toBe("");
      expect(env[AI_CREDENTIAL_REF_ENV_KEY]).toBe(credentialRefForAccount(pool.row.id));
      expect(env.KEEP).toBe("1");
      for (const key of POOL_RUN_REMOVED_ENV_KEYS) expect(Object.hasOwn(env, key)).toBe(false);
      expect(config.engine).toBe("cli");
      // The caller's config is not changed in place.
      expect(base.env.CLAUDE_CODE_OAUTH_TOKEN).toBe("stale-environment-token");
      expect(remoteStub.calls).toEqual([]);
    });

    it("uses only the bound account, also when another usable account exists", async () => {
      const { worker, pool, ownerId } = await fixture();
      const other = await account(ownerId);

      const env = (await prepare(worker, localEnvironment)).env as Record<string, unknown>;

      expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe(pool.value);
      expect(env.CLAUDE_CODE_OAUTH_TOKEN).not.toBe(other.value);
    });

    it("scans a remote target's project settings once before it reads the credential", async () => {
      const env = await sshEnvironment();
      const { worker, pool } = await fixture({ env });
      const decrypt = vi.fn(async () => pool.value);

      const config = await prepare(worker, env, { decryptCredential: decrypt });

      expect((config.env as Record<string, unknown>).CLAUDE_CODE_OAUTH_TOKEN).toBe(pool.value);
      expect(remoteStub.calls.map((call) => call.args[2])).toEqual(["ai-pool-routing-check"]);
      expect(remoteStub.calls[0]!.args[3]).toBe("/srv/work");
      expect(decrypt).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["a usage limit", { exhaustedUntil: new Date(Date.now() + 5 * HOUR), limitReason: "provider_quota", limitSource: "provider" }, "harness_ai_account_limited"],
      ["a spent credit balance", { exhaustedUntil: new Date(Date.now() + 5 * HOUR), limitReason: "credit_balance", limitSource: "provider" }, "harness_ai_account_limited"],
      ["a signed-out account", { status: "auth_failed" }, "harness_ai_account_signed_out"],
      ["an account an admin disabled", { adminDisabledAt: new Date() }, "harness_ai_account_unavailable"],
    ] as const)("fails with a fixed reason for %s, without a probe and without reading the credential", async (_name, overrides, code) => {
      const env = await sshEnvironment();
      const { worker } = await fixture({ env, accountOverrides: overrides as Partial<typeof aiAccounts.$inferInsert> });
      const decrypt = vi.fn(async () => "never");

      expect(await failureCode(prepare(worker, env, { decryptCredential: decrypt }))).toBe(code);
      expect(decrypt).not.toHaveBeenCalled();
      expect(remoteStub.calls).toEqual([]);
    });

    it("fails when the account's owner is no longer a member of the company", async () => {
      const { worker, ownerId, companyId } = await fixture();
      await db.delete(companyMemberships).where(sql`${companyMemberships.companyId} = ${companyId} and ${companyMemberships.principalId} = ${ownerId}`);

      expect(await failureCode(prepare(worker, localEnvironment))).toBe("harness_ai_account_unavailable");
    });

    it("fails when the binding names no account, and when the check has no environment", async () => {
      const { worker } = await fixture();
      expect(await failureCode(prepare(worker, null))).toBe("harness_ai_account_unavailable");
      await bind(worker, null);
      expect(await failureCode(prepare(worker, localEnvironment))).toBe("harness_ai_account_unavailable");
    });

    it("fails on a routing override in an env layer, a secret reference included, before it reads the credential", async () => {
      const { worker } = await fixture();
      const decrypt = vi.fn(async () => "never");

      expect(await failureCode(prepare(worker, localEnvironment, {
        decryptCredential: decrypt,
        envLayers: [{ HTTPS_PROXY: { type: "secret_ref", secretId: randomUUID() } }],
      }))).toBe("harness_ai_account_routing");
      expect(await failureCode(prepare(worker, localEnvironment, {
        decryptCredential: decrypt,
        config: { engine: "cli", cwd: cwd(), env: { ANTHROPIC_BASE_URL: "https://elsewhere.invalid" } },
      }))).toBe("harness_ai_account_routing");
      expect(decrypt).not.toHaveBeenCalled();
    });

    it("fails on a routing key in the remote project's settings, and on an authentication argument", async () => {
      const env = await sshEnvironment();
      const { worker } = await fixture({ env });

      remoteStub.exitCode = 42;
      expect(await failureCode(prepare(worker, env))).toBe("harness_ai_account_routing");
      remoteStub.exitCode = 44;
      expect(await failureCode(prepare(worker, env))).toBe("harness_ai_account_routing");
      remoteStub.exitCode = 0;
      remoteStub.calls = [];
      expect(await failureCode(prepare(worker, env, { config: { engine: "cli", env: {}, extraArgs: ["--settings", "x.json"] } })))
        .toBe("harness_ai_account_routing");
      expect(remoteStub.calls).toEqual([]);
    });

    it("reports an unreachable device, not a conflict, when the remote scan could not run", async () => {
      const env = await sshEnvironment();
      const { worker } = await fixture({ env });
      const decrypt = vi.fn(async () => "never");

      remoteStub.throws = new Error("ssh: connect to host runner.invalid port 22: Connection refused");
      expect(await failureCode(prepare(worker, env, { decryptCredential: decrypt }))).toBe("test_environment_unavailable");
      remoteStub.throws = null;
      remoteStub.exitCode = 255;
      expect(await failureCode(prepare(worker, env, { decryptCredential: decrypt }))).toBe("test_environment_unavailable");
      expect(decrypt).not.toHaveBeenCalled();
    });

    it("does not add an account to a device whose running accounts are at its cap", async () => {
      const env = await sshEnvironment();
      const { worker, ownerId, companyId } = await fixture({ env });
      const device = (await deviceForEnvironment(db, env, { create: true }))!;
      await db.update(aiAccountHosts).set({ maxAccounts: 1 }).where(eq(aiAccountHosts.id, device.id));
      const other = await account(ownerId);
      const busy = await agent(companyId, { defaultEnvironmentId: env.id, status: "active", lifecycleState: "ready" });
      const [running] = await db.insert(heartbeatRuns).values({
        companyId, agentId: busy.id, invocationSource: "automation", status: "running", startedAt: new Date(), contextSnapshot: {},
      }).returning();
      await insertRunSlot(db, { runId: running!.id, companyId, deviceId: device.id, accountId: other.row.id, acquiredAt: new Date() });

      expect(await failureCode(prepare(worker, env))).toBe("harness_ai_account_unavailable");

      // The same account already running there takes no new place.
      await db.update(heartbeatRuns).set({ status: "succeeded", finishedAt: new Date() }).where(eq(heartbeatRuns.id, running!.id));
      await expect(prepare(worker, env)).resolves.toBeDefined();
    });

    it("gives every reason a fixed public text", () => {
      for (const code of [
        "harness_ai_account_unavailable", "harness_ai_account_limited", "harness_ai_account_signed_out",
        "harness_ai_account_auth_failed", "harness_ai_account_probe_failed", "harness_ai_account_routing",
      ]) {
        const error = Object.assign(new Error("sk-ant-oat01-secret label Max 42"), { code });
        expect(lifecycleFailureCode(error)).toBe(code);
        const message = lifecycleFailureMessage({ stage: "host", phase: "verifying" }, error);
        expect(message).toMatch(/^Execution configuration check failed\. /);
        expect(message).toContain("Claude account");
        expect(message).not.toContain("sk-ant");
        expect(message).not.toContain("Max 42");
      }
    });
  });

  // -------------------------------------------------------------------------
  // The lifecycle check itself
  // -------------------------------------------------------------------------

  describe("agent harness verification", () => {
    const verify = (worker: AgentRow) => agentHarnessVerificationService(db, {} as never).verify({
      id: worker.id, companyId: worker.companyId, lifecycleState: "verifying", lifecycleVersion: worker.lifecycleVersion,
      lifecycleRequiredPluginIds: [], lifecycleError: null, lifecycleOperation: worker.lifecycleOperation,
    });

    it("passes a pool-bound agent whose environment carries no credential", async () => {
      const { worker, pool } = await fixture();

      await expect(verify(worker)).resolves.toBe("complete");

      expect(adapterStub.calls).toHaveLength(1);
      const env = adapterStub.calls[0]!.config.env as Record<string, unknown>;
      expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe(pool.value);
      expect(env[AI_CREDENTIAL_REF_ENV_KEY]).toBe(credentialRefForAccount(pool.row.id));
      expect(env.KEEP).toBe("1");
      expect(adapterStub.calls[0]!.executionTarget).toBeNull();
    });

    it("tests the pool account, not a saved upstream connection", async () => {
      // With this connection the old check asked the upstream service for an
      // account that does not exist here, and so tested another credential.
      const { worker, pool } = await fixture({
        agentOverrides: { runtimeConfig: { aiConnection: { mode: "connection", connectionId: randomUUID(), provider: "anthropic", method: "subscription" } } },
      });

      await expect(verify(worker)).resolves.toBe("complete");

      expect(adapterStub.calls).toHaveLength(1);
      expect((adapterStub.calls[0]!.config.env as Record<string, unknown>).CLAUDE_CODE_OAUTH_TOKEN).toBe(pool.value);
    });

    it("names the account, not the device's sign-in, when the provider refuses the pool credential", async () => {
      const { worker } = await fixture();
      adapterStub.result = helloAuthRequired();

      const error = await verify(worker).then(() => null, (thrown: unknown) => thrown);

      expect((error as { code?: string }).code).toBe("harness_ai_account_auth_failed");
      expect(lifecycleFailureMessage({ stage: "host", phase: "verifying" }, error))
        .toBe("Execution configuration check failed. The agent's Claude account could not sign in. Its owner must sign in to the account again in Company settings, then retry.");
    });

    it("names the account's check when the probe fails without a login marker, and keeps other reasons", async () => {
      const { worker } = await fixture();
      // What a real host returned for a token the provider rejects outright.
      adapterStub.result = {
        adapterType: "claude_local", status: "fail", testedAt: new Date().toISOString(),
        checks: [{ code: "claude_hello_probe_failed", level: "error", message: "Claude hello probe failed." }],
      };
      expect((await verify(worker).then(() => null, (thrown: unknown) => thrown) as { code?: string }).code)
        .toBe("harness_ai_account_probe_failed");

      adapterStub.result = {
        adapterType: "claude_local", status: "fail", testedAt: new Date().toISOString(),
        checks: [{ code: "claude_command_unresolvable", level: "error", message: "Command is not executable" }],
      };
      expect((await verify(worker).then(() => null, (thrown: unknown) => thrown) as { code?: string }).code)
        .toBe("harness_command_unavailable");
    });

    it("does not run the adapter's probe when the account is limited", async () => {
      const { worker } = await fixture({ accountOverrides: { exhaustedUntil: new Date(Date.now() + 5 * HOUR), limitReason: "provider_quota", limitSource: "provider" } });

      const error = await verify(worker).then(() => null, (thrown: unknown) => thrown);

      expect((error as { code?: string }).code).toBe("harness_ai_account_limited");
      expect(adapterStub.calls).toEqual([]);
    });

    it("leaves a device-login agent on the device's own login", async () => {
      const companyId = await company();
      const worker = await agent(companyId, { defaultEnvironmentId: localEnvironment.id });
      await bind(worker, null, "device_login");

      await expect(verify(worker)).resolves.toBe("complete");

      const env = adapterStub.calls[0]!.config.env as Record<string, unknown>;
      expect(env).toEqual({ KEEP: "1" });
    });

    it("leaves an unbound agent as it was, and keeps the old auth failure code", async () => {
      const companyId = await company();
      const worker = await agent(companyId, { defaultEnvironmentId: localEnvironment.id });
      adapterStub.result = helloAuthRequired();

      const error = await verify(worker).then(() => null, (thrown: unknown) => thrown);

      expect((error as { code?: string }).code).toBe("harness_auth_failed");
      expect(adapterStub.calls[0]!.config.env).toEqual({ KEEP: "1" });
    });
  });
});
