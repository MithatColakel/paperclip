import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agentInstructionWorkingCopies,
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  environmentLeases,
  environments,
  heartbeatRunEvents,
  heartbeatRuns,
  issues,
  principalPermissionGrants,
} from "@paperclipai/db";
import { runAdapterExecutionTargetProcess } from "@paperclipai/adapter-utils/execution-target";
import { createProviderStoppedBoundary } from "@paperclipai/adapter-utils/provider-stopped-boundary";
import {
  buildSshEnvLabFixtureConfig,
  getSshEnvLabSupport,
  shellQuote,
  startSshEnvLabFixture,
  stopSshEnvLabFixture,
  type SshEnvLabFixtureState,
} from "@paperclipai/adapter-utils/ssh";
import { registerServerAdapter, unregisterServerAdapter } from "../adapters/index.js";
import { resolveManagedInstructionsRoot } from "../services/agent-instructions.js";
import { heartbeatService } from "../services/heartbeat.js";
import { secretService } from "../services/secrets.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * A run on an SSH runner that ends as `cancelled` because it handed its own
 * task to another agent (`issue_reassigned`) is the normal end of a run in a
 * hand-off workflow. Its agent-folder edits must reach the saved folder and its
 * per-run copy on the runner must go, exactly as for a run that succeeds.
 *
 * This is the assembled heartbeat on embedded Postgres with a real SSH target
 * (the local sshd fixture) and a stand-in adapter that starts its process the
 * way every CLI adapter does. Nothing on the SSH side is mocked: the client is
 * killed by the real Stop, the remote process outlives it, and the run guard
 * stops it.
 */
const postgres = await getEmbeddedPostgresTestSupport();
const sshFixture = await getSshEnvLabSupport();
const supported = postgres.supported && sshFixture.supported;
const describeSshHeartbeat = supported ? describe : describe.skip;
if (!supported) {
  console.warn(`Skipping SSH cancelled-run agent-file tests: ${postgres.reason ?? sshFixture.reason ?? "unsupported environment"}`);
}

// The run guard needs three 5 s misses to notice the lost connection, then
// stops the process tree. The server waits for that before it reads the copy.
const TEARDOWN_DEADLINE_MS = 90_000;
const TEST_TIMEOUT_MS = 150_000;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor<T>(read: () => Promise<T | null | undefined | false>, timeoutMs: number, label: string): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs} ms waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

describeSshHeartbeat("heartbeat on an SSH runner: agent files of a cancelled run", () => {
  const adapterType = "claude_local";
  const entryFile = "AGENTS.md";
  const notesFile = "memory/2026-11-28.md";
  const previousHome = process.env.PAPERCLIP_HOME;
  const previousMasterKey = process.env.PAPERCLIP_SECRETS_MASTER_KEY;
  let home = "";
  let fixture: SshEnvLabFixtureState | null = null;
  let temporary: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let heartbeat: ReturnType<typeof heartbeatService>;
  /** The script the stand-in agent runs on the runner, per task. */
  const scripts = new Map<string, (agentHome: string) => string>();
  const agentHomes = new Map<string, string>();
  const remotePids = new Set<number>();

  beforeAll(async () => {
    home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "heartbeat-ssh-agent-files-")));
    process.env.PAPERCLIP_HOME = home;
    process.env.PAPERCLIP_SECRETS_MASTER_KEY = "ab".repeat(32);
    fixture = await startSshEnvLabFixture({ statePath: path.join(home, "ssh-fixture", "state.json") });
    temporary = await startEmbeddedPostgresTestDatabase("heartbeat-ssh-agent-files-db-");
    db = createDb(temporary.connectionString);
    heartbeat = heartbeatService(db);
    registerServerAdapter({
      type: adapterType,
      supportsLocalAgentJwt: false,
      supportsInstructionsBundle: true,
      // Same shape as the CLI adapters: one remote process, a stop receipt from
      // the process runner, and the agent-file collection before the result.
      execute: async (ctx) => {
        const workspace = ctx.context.paperclipWorkspace as { agentHome?: unknown } | undefined;
        const agentHome = typeof workspace?.agentHome === "string" ? workspace.agentHome : "";
        agentHomes.set(ctx.runId, agentHome);
        const providerStop = createProviderStoppedBoundary(ctx.onProviderStopped);
        try {
          const proc = await runAdapterExecutionTargetProcess(ctx.runId, ctx.executionTarget, "sh", ["-c", scripts.get(String(ctx.context.issueId))!(agentHome)], {
            onProcessStopped: providerStop.beginInvocation(),
            cwd: process.cwd(),
            env: {},
            timeoutSec: 120,
            graceSec: 2,
            onLog: ctx.onLog,
            onSpawn: ctx.onSpawn,
          });
          // A finished turn closes its task, so no follow-up run is queued for it.
          if (proc.exitCode === 0 && typeof ctx.context.issueId === "string") {
            await db.update(issues).set({ status: "done", completedAt: new Date() }).where(eq(issues.id, ctx.context.issueId));
          }
          return { exitCode: proc.exitCode, signal: proc.signal, timedOut: proc.timedOut, resultJson: {} };
        } finally {
          await providerStop.collectBeforeRestore();
        }
      },
      testEnvironment: async () => ({ adapterType, status: "pass", checks: [], testedAt: new Date().toISOString() }),
    });
  }, 60_000);

  afterAll(async () => {
    await heartbeat?.drainActiveRunExecutions();
    unregisterServerAdapter(adapterType);
    for (const pid of remotePids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already gone, which is what the tests assert.
      }
    }
    await db?.$client.end({ timeout: 0 });
    await temporary?.cleanup();
    if (fixture) await stopSshEnvLabFixture(fixture.statePath).catch(() => undefined);
    if (previousHome === undefined) delete process.env.PAPERCLIP_HOME; else process.env.PAPERCLIP_HOME = previousHome;
    if (previousMasterKey === undefined) delete process.env.PAPERCLIP_SECRETS_MASTER_KEY; else process.env.PAPERCLIP_SECRETS_MASTER_KEY = previousMasterKey;
    if (home) await fs.rm(home, { recursive: true, force: true });
  }, 60_000);

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function seed() {
    const companyId = randomUUID(), agentId = randomUUID(), userId = randomUUID(), environmentId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "SSH hand-off fixture", issuePrefix: `S${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    await db.insert(authUsers).values({ id: userId, name: "Owner", email: `${userId}@example.test`, createdAt: new Date(), updatedAt: new Date() });
    await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId, membershipRole: "operator" });
    await db.insert(principalPermissionGrants).values({ companyId, principalType: "user", principalId: userId, permissionKey: "agents:configure", scope: { agentIds: [agentId] } });

    const sshConfig = await buildSshEnvLabFixtureConfig(fixture!);
    const secret = await secretService(db).create(companyId, {
      name: `ssh-fixture-key-${randomUUID()}`,
      provider: "local_encrypted",
      value: sshConfig.privateKey!,
    });
    await secretService(db).createBinding({ companyId, secretId: secret.id, targetType: "environment", targetId: environmentId, configPath: "privateKeySecretRef" });
    await db.insert(environments).values({
      id: environmentId,
      companyId,
      name: `Fixture SSH runner ${environmentId.slice(0, 8)}`,
      driver: "ssh",
      status: "active",
      config: { ...sshConfig, privateKey: null, privateKeySecretRef: { type: "secret_ref", secretId: secret.id, version: "latest" } },
    });

    const root = resolveManagedInstructionsRoot({ companyId, id: agentId, name: "Project Manager", adapterConfig: {} });
    await fs.mkdir(path.join(root, "memory"), { recursive: true });
    await fs.writeFile(path.join(root, entryFile), "# Project Manager\n");
    await fs.writeFile(path.join(root, notesFile), "06:03 morning notes\n");
    const cwd = await fs.mkdtemp(path.join(home, "workspace-"));
    await db.insert(agents).values({
      id: agentId,
      companyId,
      name: "Project Manager",
      adapterType,
      status: "idle",
      defaultEnvironmentId: environmentId,
      adapterConfig: { cwd, instructionsBundleMode: "managed", instructionsRootPath: root, instructionsEntryFile: entryFile },
    });
    await db.insert(companyMemberships).values({ companyId, principalType: "agent", principalId: agentId, membershipRole: "member" });
    return { companyId, agentId, userId, environmentId, root };
  }

  async function wake(f: Awaited<ReturnType<typeof seed>>, issueNumber: number, script: (agentHome: string) => string) {
    const issueId = randomUUID();
    scripts.set(issueId, script);
    await db.insert(issues).values({ id: issueId, companyId: f.companyId, title: `Task ${issueNumber}`, status: "todo", assigneeAgentId: f.agentId, responsibleUserId: f.userId, issueNumber });
    const run = await heartbeat.wakeup(f.agentId, { source: "on_demand", triggerDetail: "manual", reason: "manual", payload: { issueId }, contextSnapshot: { issueId } });
    expect(run).not.toBeNull();
    return { runId: run!.id, issueId };
  }

  function remoteCopyDir(f: Awaited<ReturnType<typeof seed>>, runId: string) {
    return path.join(fixture!.workspaceDir, ".paperclip-runtime", "agent-files", f.agentId, runId);
  }

  /** The server keeps its own mirror of a run's copy while the run owns it. */
  function serverMirrorDir(f: Awaited<ReturnType<typeof seed>>, runId: string) {
    return path.join(path.dirname(f.root), "file-sync", "runs", runId);
  }

  const gone = (target: string) => fs.stat(target).then(() => "still there", (error) => error.code as string);

  /**
   * Starts the stand-in agent on a task: it notes what it did and is about to
   * hand the task on. The server stops the run while that request is answered,
   * but the agent has no PTY: it still writes one more note (`finishLastNote`)
   * and runs on until the run guard ends it.
   */
  async function startHandOffRun(f: Awaited<ReturnType<typeof seed>>) {
    const marker = path.join(home, `agent-ready-${randomUUID()}`);
    const handedOff = path.join(home, `agent-handed-off-${randomUUID()}`);
    const lastNoteWritten = path.join(home, `agent-last-note-${randomUUID()}`);
    const { runId, issueId } = await wake(f, 1, (agentHome) => [
      `notes=${shellQuote(path.posix.join(agentHome, notesFile))}`,
      `printf '07:22 handed the task to QA\\n' >> "$notes"`,
      `printf '%s\\n' "$$" > ${shellQuote(marker)}`,
      `while [ ! -f ${shellQuote(handedOff)} ]; do sleep 1; done`,
      `printf '07:23 last note after the hand-off\\n' >> "$notes"`,
      `: > ${shellQuote(lastNoteWritten)}`,
      "i=0; while [ \"$i\" -lt 600 ]; do sleep 1; i=$((i + 1)); done",
    ].join("\n"));
    const remotePid = Number(await waitFor(async () => (await fs.readFile(marker, "utf8").catch(() => "")).trim(), 60_000, "the agent's first note"));
    remotePids.add(remotePid);
    const copyDir = remoteCopyDir(f, runId);
    expect(agentHomes.get(runId)).toBe(copyDir);
    expect(await fs.readFile(path.join(copyDir, notesFile), "utf8")).toBe("06:03 morning notes\n07:22 handed the task to QA\n");
    const finishLastNote = async () => {
      await fs.writeFile(handedOff, "");
      await waitFor(() => fs.stat(lastNoteWritten).then(() => true, () => false), 30_000, "the agent's last note");
    };
    return { runId, issueId, remotePid, copyDir, finishLastNote };
  }

  /** What the issue route does when a run reassigns its own task. */
  async function handOff(runId: string) {
    const [run] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, runId));
    const cancelled = await heartbeat.cancelRun(runId, "Cancelled before issue reassignment", {
      errorCode: "issue_reassigned",
      resultJson: { reassignmentStopConfirmed: true, issueMutationStopId: randomUUID(), handoffByStoppedRun: true },
      eventMessage: "run cancelled before issue reassignment",
      eventPayload: { issueId: run?.contextSnapshot?.issueId },
    });
    expect(cancelled?.status).toBe("cancelled");
    expect(cancelled?.errorCode).toBe("issue_reassigned");
  }

  async function teardownOf(runId: string) {
    await waitFor(async () => {
      const leases = await db.select().from(environmentLeases).where(eq(environmentLeases.heartbeatRunId, runId));
      return leases.length > 0 && leases.every((lease) => lease.status !== "active");
    }, TEARDOWN_DEADLINE_MS, "the stopped run's teardown");
    await heartbeat.drainActiveRunExecutions();
  }

  it("saves the edits of a run cancelled with issue_reassigned and removes its copy from the runner", async () => {
    const f = await seed();
    const { runId, remotePid, copyDir, finishLastNote } = await startHandOffRun(f);
    await handOff(runId);
    // The connection is gone, the process on the runner is not: Stop only
    // killed the SSH client. Reading the copy now would miss the last note.
    expect(isAlive(remotePid)).toBe(true);
    await finishLastNote();
    await teardownOf(runId);

    const [finished] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, runId));
    expect(finished?.status).toBe("cancelled");
    expect(finished?.errorCode).toBe("issue_reassigned");

    // 1. The edits reached the saved folder, including the note written after Stop.
    expect.soft(await fs.readFile(path.join(f.root, notesFile), "utf8")).toBe(
      "06:03 morning notes\n07:22 handed the task to QA\n07:23 last note after the hand-off\n",
    );
    // 2. The run's copy is gone from the runner, and so is the server's mirror of it.
    expect.soft(await gone(copyDir)).toBe("ENOENT");
    expect.soft(await gone(serverMirrorDir(f, runId))).toBe("ENOENT");
    // 3. The record says so: a save, not a loss report.
    const [copy] = await db.select().from(agentInstructionWorkingCopies).where(and(
      eq(agentInstructionWorkingCopies.companyId, f.companyId), eq(agentInstructionWorkingCopies.runId, runId)));
    expect.soft({ state: copy?.state, errorCode: copy?.errorCode, cleanupPending: copy?.receipt?.cleanupPending })
      .toEqual({ state: "saved", errorCode: null, cleanupPending: false });
    const events = await db.select().from(heartbeatRunEvents).where(eq(heartbeatRunEvents.runId, runId));
    const saves = events.filter((event) => event.eventType === "instruction_save").map((event) => event.payload?.state);
    expect.soft(saves).toEqual(["saved"]);
    // The copy was read only after the agent's process on the runner had ended.
    expect.soft(isAlive(remotePid)).toBe(false);
    // Stop here when the save failed: the next run would only repeat the loss.
    expect(copy?.state).toBe("saved");

    // 4. The agent's next run starts from the saved notes, not from the old version.
    const nextMarker = path.join(home, `agent-next-${randomUUID()}`);
    const next = await wake(f, 2, (agentHome) => `cat ${shellQuote(path.posix.join(agentHome, notesFile))} > ${shellQuote(nextMarker)}`);
    await heartbeat.drainActiveRunExecutions();
    const [nextRun] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, next.runId));
    expect(nextRun?.status, nextRun?.error ?? undefined).toBe("succeeded");
    expect(await fs.readFile(nextMarker, "utf8")).toBe(
      "06:03 morning notes\n07:22 handed the task to QA\n07:23 last note after the hand-off\n",
    );
    expect(await gone(remoteCopyDir(f, next.runId))).toBe("ENOENT");
    // The stopped run's receipt is on the run, where the run page reads it.
    expect(finished?.resultJson?.instructionSave).toMatchObject({ state: "saved", contract: "agent_files" });
  }, TEST_TIMEOUT_MS);

  it("starts the agent's next run from the stopped run's saved edits when it is queued right behind the hand-off", async () => {
    const f = await seed();
    const { runId, remotePid, finishLastNote } = await startHandOffRun(f);
    await handOff(runId);
    // The hand-off frees the agent, so its next queued task starts at once,
    // while the stopped run's process and its copy are still on the runner.
    const next = await wake(f, 2, (agentHome) => `printf '07:40 note of the next task\\n' >> ${shellQuote(path.posix.join(agentHome, notesFile))}`);
    expect(isAlive(remotePid)).toBe(true);
    await finishLastNote();
    await teardownOf(runId);

    const [nextRun] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, next.runId));
    expect(nextRun?.status, nextRun?.error ?? undefined).toBe("succeeded");
    // Neither run's notes replaced the other's: the next run waited for the
    // stopped run's save and started from it.
    expect(await fs.readFile(path.join(f.root, notesFile), "utf8")).toBe(
      "06:03 morning notes\n07:22 handed the task to QA\n07:23 last note after the hand-off\n07:40 note of the next task\n",
    );
    const states = await db.select({ runId: agentInstructionWorkingCopies.runId, state: agentInstructionWorkingCopies.state })
      .from(agentInstructionWorkingCopies).where(eq(agentInstructionWorkingCopies.companyId, f.companyId));
    expect(Object.fromEntries(states.map((row) => [row.runId, row.state]))).toEqual({ [runId]: "saved", [next.runId]: "saved" });
    for (const id of [runId, next.runId]) {
      expect(await gone(remoteCopyDir(f, id))).toBe("ENOENT");
      expect(await gone(serverMirrorDir(f, id))).toBe("ENOENT");
    }
  }, TEST_TIMEOUT_MS);

  it("reads nothing and keeps the copy while the host cannot confirm that the agent's process has ended", async () => {
    // No time for the host to end the process: the one check finds it running.
    vi.stubEnv("PAPERCLIP_SSH_RUN_STOP_WAIT_SEC", "0");
    const f = await seed();
    const { runId, remotePid, copyDir, finishLastNote } = await startHandOffRun(f);
    await handOff(runId);
    const nextMarker = path.join(home, `agent-next-${randomUUID()}`);
    const next = await wake(f, 2, (agentHome) => `cat ${shellQuote(path.posix.join(agentHome, notesFile))} > ${shellQuote(nextMarker)}`);
    await teardownOf(runId);

    // The process outlived the teardown, so nothing was read, saved or removed.
    expect(isAlive(remotePid)).toBe(true);
    expect(await fs.readFile(path.join(f.root, notesFile), "utf8")).toBe("06:03 morning notes\n");
    expect(await gone(copyDir)).toBe("still there");
    const [copy] = await db.select().from(agentInstructionWorkingCopies).where(and(
      eq(agentInstructionWorkingCopies.companyId, f.companyId), eq(agentInstructionWorkingCopies.runId, runId)));
    expect({ state: copy?.state, errorCode: copy?.errorCode, processStoppedAt: copy?.processStoppedAt })
      .toEqual({ state: "unavailable", errorCode: "INSTRUCTION_COLLECTION_UNAVAILABLE", processStoppedAt: null });
    const events = await db.select().from(heartbeatRunEvents).where(eq(heartbeatRunEvents.runId, runId));
    expect(events.filter((event) => event.eventType === "instruction_save").map((event) => [event.level, event.payload?.state]))
      .toEqual([["warn", "unavailable"]]);
    const [finished] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, runId));
    expect(finished?.resultJson?.instructionSave).toBeUndefined();

    // The agent's next run was released with the teardown and works from the last saved folder.
    const [nextRun] = await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, next.runId));
    expect(nextRun?.status, nextRun?.error ?? undefined).toBe("succeeded");
    expect(await fs.readFile(nextMarker, "utf8")).toBe("06:03 morning notes\n");

    // The agent still finishes its note in the copy that stayed; the run guard then ends it.
    await finishLastNote();
    expect(await fs.readFile(path.join(copyDir, notesFile), "utf8")).toBe(
      "06:03 morning notes\n07:22 handed the task to QA\n07:23 last note after the hand-off\n",
    );
    await waitFor(async () => !isAlive(remotePid), 60_000, "the run guard to end the agent's process");
  }, TEST_TIMEOUT_MS);
});
