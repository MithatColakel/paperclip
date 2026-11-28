import { beforeEach, describe, expect, it, vi } from "vitest";
import { awaitOwedAgentFileSaves, createHeartbeatInstructionWorkingCopy, settleOwedAgentFileSave } from "./instruction-working-copy.js";
import { AGENT_FILES_CONTRACT } from "../agent-file-store.js";
import { AgentDirectoryReuseInvalidatedError } from "../agent-directory-working-copies.js";

const native = vi.hoisted(() => ({ reserve: vi.fn(), claim: vi.fn() }));
vi.mock("../native-runtime/index.js", async importOriginal => ({
  ...await importOriginal<typeof import("../native-runtime/index.js")>(),
  reserveWarmNativeInstructionDirectory: native.reserve,
  claimWarmNativeInstructionCopy: native.claim,
}));

type Input = Parameters<typeof createHeartbeatInstructionWorkingCopy>[0];
type Prepare = Parameters<ReturnType<typeof createHeartbeatInstructionWorkingCopy>["prepare"]>[0];
type Copy = NonNullable<Awaited<ReturnType<Input["instructionCopies"]["prepare"]>>>;

function fixture(executionTarget: Input["workspace"]["executionTarget"] = null, acpxAgent?: string) {
  let run = { id: "current-run", companyId: "company", agentId: "agent", runnerProfileJson: null, status: "queued" } as ReturnType<Input["readRun"]>;
  const copy = { runId: run.id, companyId: run.companyId, agentId: run.agentId,
    localRoot: "/workspace/copy", executionRoot: "/workspace/copy", entryFile: "AGENTS.md",
    state: "prepared", receipt: { schema: AGENT_FILES_CONTRACT, warm: true }, errorCode: null, errorMessage: null,
  } as unknown as Copy;
  const copies = {
    prepare: vi.fn<Input["instructionCopies"]["prepare"]>().mockResolvedValue(copy),
    collectStopped: vi.fn<Input["instructionCopies"]["collectStopped"]>().mockResolvedValue({ ...copy, state: "saved" }),
    checkpointWarm: vi.fn<Input["instructionCopies"]["checkpointWarm"]>().mockResolvedValue({ ...copy, state: "warm_saved", receipt: { ...copy.receipt, checkpointState: "unchanged" } }),
    hasChanges: vi.fn().mockResolvedValue(false), canReuseWarm: vi.fn().mockResolvedValue(true),
    reportRetirementUnconfirmed: vi.fn().mockResolvedValue(null),
  };
  const appendRunEvent = vi.fn().mockResolvedValue(undefined);
  const context = { paperclipWorkspace: { agentHome: "/canonical" } } as Record<string, unknown>;
  const controller = createHeartbeatInstructionWorkingCopy({
    db: {} as Input["db"], instructionCopies: copies as unknown as Input["instructionCopies"],
    readRun: () => run,
    agent: { id: "agent", companyId: "company", adapterType: acpxAgent ? "paperclip_runner" : "codex_local", adapterConfig: { lifecycleMode: "warm", ...(acpxAgent ? { provider: "acpx", acpxAgent } : {}) }, runtimeConfig: {} } as unknown as Input["agent"],
    context,
    session: { taskSession: null, taskSessionForRun: { lastRunId: "previous-run" }, sessionConfigMetadata: {} as Input["session"]["sessionConfigMetadata"] },
    workspace: { executionTarget, executionWorkspace: { cwd: "/workspace" } as Input["workspace"]["executionWorkspace"], persistedExecutionWorkspace: null },
    appendRunEvent,
  });
  const prepare: Prepare = { runtimeConfig: { retained: true }, hasInstructionFilesystem: true,
    nativeRuntimeResolution: { kind: "native", profile: { backend: acpxAgent ? "acpx_runtime" : "codex_app_server" } } as Prepare["nativeRuntimeResolution"] };
  const reservation = { reuseRunId: "previous-run", adopt: vi.fn(), release: vi.fn().mockResolvedValue(undefined) };
  native.reserve.mockResolvedValue(reservation);
  return { controller, copies, copy, context, prepare, reservation, appendRunEvent,
    replaceRun: () => { run = { ...run, status: "running" }; return run; } };
}

beforeEach(() => { vi.clearAllMocks(); native.claim.mockResolvedValue(null); });

describe("instruction working-copy extraction boundary", () => {
  it("leaves the persistent agent home with the task provider", async () => {
    const task = vi.fn();
    const f = fixture({ kind: "remote", transport: "sandbox", providerKey: "plugin", remoteCwd: "/unused", leaseId: "task-lease",
      runnerTask: task, runnerLifecyclePolicy: { mode: "per_turn", idleTimeoutMs: null } });
    await f.controller.prepare(f.prepare);
    await f.controller.collectStoppedInstructions();
    expect(f.controller.nativeInstructionWorkingCopy()).toBeUndefined();
    expect(f.copies.prepare).not.toHaveBeenCalled();
    expect(f.copies.collectStopped).not.toHaveBeenCalled();
    expect(task).not.toHaveBeenCalled();
  });

  it.each([
    ["copilot", false, true], ["copilot", true, true],
    ["cursor", false, true], ["cursor", true, true],
    ["claude", false, false], ["claude", true, false],
  ] as const)("prepares %s instructions with the expected warm ownership on remote=%s", async (agent, remote, warm) => {
    const target: Input["workspace"]["executionTarget"] = remote
      ? { kind: "remote", transport: "sandbox", remoteCwd: "/workspace", runnerLifecyclePolicy: { mode: "warm", idleTimeoutMs: 300_000 } }
      : null;
    const f = fixture(target, agent);
    await f.controller.prepare(f.prepare);
    expect(f.copies.prepare).toHaveBeenCalledWith(expect.objectContaining({ warm, reuseRunId: warm ? "previous-run" : undefined }));
    if (warm) expect(native.reserve).toHaveBeenCalledWith(expect.objectContaining({ previousRunId: "previous-run", runId: "current-run", target }));
    else expect(native.reserve).not.toHaveBeenCalled();
  });

  it.each(["openai_dot_mcp", "muse_external"])("does not prepare an instruction filesystem for %s", async backend => {
    const f = fixture();
    const result = await f.controller.prepare({ ...f.prepare, hasInstructionFilesystem: false,
      nativeRuntimeResolution: { kind: "native", profile: { backend } } as Prepare["nativeRuntimeResolution"] });
    expect(result).toEqual(f.prepare.runtimeConfig);
    expect(f.copies.prepare).not.toHaveBeenCalled();
    expect(native.reserve).not.toHaveBeenCalled();
    expect(f.controller.instructionCopy).toBeNull();
  });

  it("changes instruction preparation identity before claiming a copy when duplex changes", async () => {
    const keys: (string | undefined)[] = [];
    for (const enabled of [false, false, true]) {
      const f = fixture({ kind: "remote", transport: "sandbox", remoteCwd: "/workspace", enableSandboxDuplexBridge: enabled });
      await f.controller.prepare({ ...f.prepare, nativeRuntimeResolution: {
        kind: "native", profile: { backend: "opencode_server" },
      } as Prepare["nativeRuntimeResolution"] });
      keys.push(f.controller.nativeInstructionWorkingCopy()?.preparationKey);
    }
    expect(keys[0]).toBeTypeOf("string");
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it("retains a warm reservation for outer cleanup when subsequent preparation throws", async () => {
    const f = fixture();
    f.copies.prepare.mockRejectedValue(new Error("preparation interrupted"));
    await expect(f.controller.prepare(f.prepare)).rejects.toThrow("preparation interrupted");
    expect(f.controller.nativeInstructionReservation).toBe(f.reservation);
    expect(f.controller.instructionCopy).toBeNull();
    await f.controller.nativeInstructionReservation?.release();
    expect(f.reservation.release).toHaveBeenCalledOnce();
  });

  it("publishes transferred copy ownership before fallible preparation bookkeeping", async () => {
    const f = fixture();
    f.copies.prepare.mockImplementation(async input => {
      input.onWarmHandoff?.(f.copy);
      throw new Error("bookkeeping interrupted");
    });
    await expect(f.controller.prepare(f.prepare)).rejects.toThrow("bookkeeping interrupted");
    expect(f.controller.instructionCopy).toBe(f.copy);
    expect(f.reservation.adopt).toHaveBeenCalledWith(f.copy.executionRoot, f.controller.collectStoppedInstructions);
    await f.controller.nativeInstructionReservation?.release();
    expect(f.reservation.release).toHaveBeenCalledOnce();
  });

  it("releases invalidated reuse before fresh preparation and exposes the replacement copy", async () => {
    const f = fixture(), order: string[] = [];
    f.reservation.release.mockImplementation(async () => { order.push("release"); });
    f.copies.prepare.mockImplementationOnce(async () => { order.push("reuse"); throw new AgentDirectoryReuseInvalidatedError("canonical changed"); })
      .mockImplementationOnce(async () => { order.push("fresh"); return f.copy; });
    const config = await f.controller.prepare(f.prepare);
    expect(order).toEqual(["reuse", "release", "fresh"]);
    expect(f.copies.prepare.mock.calls.map(([input]) => input.reuseRunId)).toEqual(["previous-run", undefined]);
    expect(f.controller.nativeInstructionReservation).toBeNull();
    expect(config).toMatchObject({ retained: true, instructionsFilePath: "/workspace/copy/AGENTS.md" });
    expect(f.controller.instructionCopy).toBe(f.copy);
  });

  it("reads the current run row and receipt during stopped collection and warm checkpoints", async () => {
    const f = fixture();
    await f.controller.prepare(f.prepare);
    const running = f.replaceRun();
    await f.controller.collectStoppedInstructions();
    expect(f.appendRunEvent.mock.calls.at(-1)?.[0]).toBe(running);
    expect(f.controller.getInstructionSave()).toMatchObject({ state: "saved" });
    expect(await f.controller.nativeInstructionWorkingCopy()?.checkpointWarm?.()).toBe(true);
    expect(f.controller.getInstructionSave()).toMatchObject({ state: "unchanged" });
    expect(f.appendRunEvent.mock.calls.at(-1)?.[0]).toBe(running);
    expect(f.context.paperclipWorkspace).toMatchObject({ agentHome: f.copy.executionRoot, agentHomeForPermissions: "/canonical" });
  });
});

/**
 * A stopped-provider run (every CLI adapter) saves its agent files in its own
 * teardown, which can end after the run's terminal status. These tests drive
 * the per-run controller the way the executor does.
 */
describe("agent files of a stopped run", () => {
  const sshTarget = { kind: "remote", transport: "ssh", environmentId: "environment", remoteCwd: "/home/runner/work",
    spec: { host: "runner.invalid", port: 22, username: "runner", remoteWorkspacePath: "/home/runner/work", remoteCwd: "/home/runner/work",
      privateKey: null, knownHosts: null, strictHostKeyChecking: true } } as Input["workspace"]["executionTarget"];
  const legacy = { kind: "legacy" } as unknown as Prepare["nativeRuntimeResolution"];
  let sequence = 0;

  /** `ended`: the runs the database reports as ended. */
  function stopped(executionTarget: Input["workspace"]["executionTarget"], ended: () => string[] = () => []) {
    const agentId = `agent-${++sequence}`;
    const updates: unknown[] = [];
    const queries: number[] = [];
    const db = {
      select: () => ({ from: () => ({ where: async () => { queries.push(1); return ended().map(id => ({ id })); } }) }),
      update: () => ({ set: (values: unknown) => ({ where: async () => { updates.push(values); } }) }),
    } as unknown as Input["db"];
    const controllerFor = (runId: string) => {
      const run = { id: runId, companyId: "company", agentId, runnerProfileJson: null, status: "running" } as ReturnType<Input["readRun"]>;
      const copy = { runId, companyId: "company", agentId, localRoot: `/server/${runId}/live`, executionRoot: `/home/runner/work/.paperclip-runtime/agent-files/${agentId}/${runId}`,
        entryFile: "AGENTS.md", state: "prepared", processStoppedAt: null, receipt: { schema: AGENT_FILES_CONTRACT }, errorCode: null, errorMessage: null,
        candidateHash: "hash" } as unknown as Copy;
      const copies = {
        prepare: vi.fn<Input["instructionCopies"]["prepare"]>().mockResolvedValue(copy),
        get: vi.fn<Input["instructionCopies"]["get"]>().mockResolvedValue(copy),
        collectStopped: vi.fn<Input["instructionCopies"]["collectStopped"]>().mockResolvedValue({ ...copy, state: "saved" }),
        confirmRemoteStop: vi.fn<Input["instructionCopies"]["confirmRemoteStop"]>().mockResolvedValue(true),
      };
      const appendRunEvent = vi.fn().mockResolvedValue(undefined);
      const controller = createHeartbeatInstructionWorkingCopy({
        db, instructionCopies: copies as unknown as Input["instructionCopies"], readRun: () => run,
        agent: { id: agentId, companyId: "company", adapterType: "claude_local", adapterConfig: {}, runtimeConfig: {} } as Input["agent"],
        context: { paperclipWorkspace: { agentHome: "/canonical" } } as Record<string, unknown>,
        session: { taskSession: null, taskSessionForRun: null, sessionConfigMetadata: {} as Input["session"]["sessionConfigMetadata"] },
        workspace: { executionTarget, executionWorkspace: { cwd: "/workspace" } as Input["workspace"]["executionWorkspace"], persistedExecutionWorkspace: null },
        appendRunEvent,
      });
      const prepare = () => controller.prepare({ runtimeConfig: {}, hasInstructionFilesystem: true, nativeRuntimeResolution: legacy });
      return { run, copy, copies, controller, prepare, appendRunEvent };
    };
    return { agentId, db, updates, queries, controllerFor };
  }
  const cancelled = { status: "cancelled", errorCode: "issue_reassigned" };

  it("asks the host once the adapter is done, then saves and keeps the receipt on the run", async () => {
    const f = stopped(sshTarget);
    const run = f.controllerFor("run-1");
    await run.prepare();
    await run.controller.collectAfterRemoteStop(cancelled);
    expect(run.copies.confirmRemoteStop).toHaveBeenCalledWith({ companyId: "company", runId: "run-1", target: sshTarget });
    expect(run.copies.collectStopped).toHaveBeenCalledWith({ companyId: "company", runId: "run-1", target: sshTarget });
    expect(run.controller.getInstructionSave()).toMatchObject({ state: "saved", contract: "agent_files" });
    expect(run.appendRunEvent).toHaveBeenCalledWith(run.run, expect.objectContaining({ eventType: "instruction_save", level: "info", message: "Agent files saved." }));
    expect(f.updates).toHaveLength(1);
  });

  it("claims no save when the host does not confirm that the process has ended", async () => {
    const f = stopped(sshTarget);
    const run = f.controllerFor("run-1");
    run.copies.confirmRemoteStop.mockResolvedValue(false);
    await run.prepare();
    await run.controller.collectAfterRemoteStop(cancelled);
    expect(run.copies.collectStopped).not.toHaveBeenCalled();
    expect(run.controller.getInstructionSave()).toBeNull();
    expect(f.updates).toEqual([]);
  });

  it.each([
    ["a server that is shutting down", sshTarget, { status: "interrupted", errorCode: "server_shutdown_interrupted" }, {}],
    ["a copy the provider's own stop receipt already covers", sshTarget, cancelled, { processStoppedAt: new Date() }],
    ["a copy that is already collected", sshTarget, cancelled, { state: "saved" }],
    ["a local run", null, cancelled, {}],
    ["a sandbox run", { kind: "remote", transport: "sandbox", remoteCwd: "/workspace" } as Input["workspace"]["executionTarget"], cancelled, {}],
  ] as const)("does not ask the host for %s", async (_label, target, settledRun, copyState) => {
    const f = stopped(target);
    const run = f.controllerFor("run-1");
    run.copies.get.mockResolvedValue({ ...run.copy, ...copyState } as Copy);
    await run.prepare();
    await run.controller.collectAfterRemoteStop(settledRun);
    expect(run.copies.confirmRemoteStop).not.toHaveBeenCalled();
    expect(run.copies.collectStopped).not.toHaveBeenCalled();
  });

  it("holds the agent's next run until an ended run has saved, and no longer", async () => {
    const f = stopped(sshTarget, () => ["run-1"]);
    const first = f.controllerFor("run-1");
    await first.prepare();
    const next = f.controllerFor("run-2");
    const order: string[] = [];
    next.copies.prepare.mockImplementation(async () => { order.push("next run restores its copy"); return next.copy; });
    first.copies.collectStopped.mockImplementation(async () => { order.push("ended run saves"); return { ...first.copy, state: "saved" } as Copy; });

    const preparing = next.prepare();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(order).toEqual([]);
    await first.controller.collectAfterRemoteStop(cancelled);
    await preparing;

    expect(order).toEqual(["ended run saves", "next run restores its copy"]);
    expect(next.appendRunEvent).not.toHaveBeenCalled();
    settleOwedAgentFileSave(next.run);
  });

  it("releases the next run when the ended run's teardown ends without a save", async () => {
    const f = stopped(sshTarget, () => ["run-1"]);
    const first = f.controllerFor("run-1");
    first.copies.confirmRemoteStop.mockResolvedValue(false);
    await first.prepare();
    const next = f.controllerFor("run-2");
    const preparing = next.prepare();
    await first.controller.collectAfterRemoteStop(cancelled);
    await preparing;
    expect(next.copies.prepare).toHaveBeenCalledOnce();
    settleOwedAgentFileSave(next.run);
  });

  it("does not wait for a run of the agent that is still running, or for another agent", async () => {
    const f = stopped(sshTarget, () => []);
    const concurrent = f.controllerFor("run-1");
    await concurrent.prepare();
    const next = f.controllerFor("run-2");
    await next.prepare();
    expect(next.copies.prepare).toHaveBeenCalledOnce();

    const other = stopped(sshTarget, () => ["run-1"]);
    const unrelated = other.controllerFor("run-9");
    await unrelated.prepare();
    expect(other.queries).toEqual([]);
    for (const run of [concurrent.run, next.run, unrelated.run]) settleOwedAgentFileSave(run);
  });

  it("stops waiting after the bound, says so on the run, and restores the last saved folder", async () => {
    const f = stopped(sshTarget, () => ["run-1"]);
    const first = f.controllerFor("run-1");
    await first.prepare();
    const next = f.controllerFor("run-2");

    expect(await awaitOwedAgentFileSaves(f.db, next.run, 15)).toEqual({ runIds: ["run-1"], timedOut: true });

    vi.stubEnv("PAPERCLIP_AGENT_FILE_SAVE_WAIT_MS", "15");
    try {
      await next.prepare();
    } finally {
      vi.unstubAllEnvs();
    }
    expect(next.copies.prepare).toHaveBeenCalledOnce();
    expect(next.appendRunEvent).toHaveBeenCalledWith(next.run, expect.objectContaining({
      eventType: "instruction_save", level: "warn", payload: expect.objectContaining({ code: "AGENT_FILES_EARLIER_SAVE_PENDING", runIds: ["run-1"] }),
    }));
    for (const run of [first.run, next.run]) settleOwedAgentFileSave(run);
  });

  it("starts the run anyway when the wait itself fails", async () => {
    const f = stopped(sshTarget, () => { throw new Error("database unavailable"); });
    const first = f.controllerFor("run-1");
    await first.prepare();
    const next = f.controllerFor("run-2");
    await next.prepare();
    expect(next.copies.prepare).toHaveBeenCalledOnce();
    expect(next.appendRunEvent).not.toHaveBeenCalled();
    for (const run of [first.run, next.run]) settleOwedAgentFileSave(run);
  });

  it("settles a run's owed save once, whichever teardown step gets there first", async () => {
    const f = stopped(sshTarget, () => ["run-1"]);
    const first = f.controllerFor("run-1");
    await first.prepare();
    // The provider's own stop receipt collected it; the teardown step and the
    // executor's last line then find nothing left to settle.
    await first.controller.collectStoppedInstructions();
    await first.controller.collectAfterRemoteStop(cancelled);
    settleOwedAgentFileSave(first.run);
    expect(await awaitOwedAgentFileSaves(f.db, f.controllerFor("run-2").run, 15)).toEqual({ runIds: [], timedOut: false });
    expect(f.queries).toEqual([]);
  });
});
