import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as serverUtils from "./server-utils.js";
import { runAdapterExecutionTargetProcess } from "./execution-target.js";
import {
  buildSshEnvLabFixtureConfig,
  buildSshRunStopCheckScript,
  buildSshRunStopRecordStep,
  buildSshSpawnTarget,
  confirmSshRunStopped,
  getSshEnvLabSupport,
  parseSshRunStopState,
  sshRunStopRecordPath,
  startSshEnvLabFixture,
  stopSshEnvLabFixture,
  type SshEnvLabFixtureState,
} from "./ssh.js";

const execFileAsync = promisify(execFile);

// The run guard needs three 5 s misses to notice a lost connection.
const STOP_WAIT_SECONDS = 40;
const TEST_TIMEOUT_MS = 90_000;
// macOS /bin/sh is bash 3.2 and Debian's is dash. Both run these scripts on a host.
const SHELLS = ["/bin/sh", "/bin/bash", "/bin/dash"];

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out after ${timeoutMs} ms waiting for ${label}`);
}

async function availableShells(): Promise<string[]> {
  const checks = await Promise.all(SHELLS.map((shell) => execFileAsync(shell, ["-c", "true"]).then(() => shell, () => null)));
  return checks.filter((shell): shell is string => shell !== null);
}

const exists = (target: string) => stat(target).then(() => true, () => false);

describe("SSH run stop record", () => {
  let scratch = "";
  const children = new Set<ChildProcess>();

  beforeAll(async () => {
    scratch = await mkdtemp(path.join(os.tmpdir(), "paperclip-ssh-run-stop-"));
  });

  afterAll(async () => {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  });

  afterEach(() => {
    for (const child of children) child.kill("SIGKILL");
    children.clear();
    vi.restoreAllMocks();
  });

  it("names one record per run under the workspace's runtime directory", () => {
    expect(sshRunStopRecordPath({ remoteWorkspacePath: "/home/runner/work" }, "0c0f5b6e-6a52-4b1e-9f5a-2d1f7c8f1a10"))
      .toBe("/home/runner/work/.paperclip-runtime/run-stop/0c0f5b6e-6a52-4b1e-9f5a-2d1f7c8f1a10");
    // A run id that could leave the directory, or no workspace, names no record.
    for (const runId of ["", "../escape", "a/b", "a b", "x".repeat(129)]) {
      expect(sshRunStopRecordPath({ remoteWorkspacePath: "/home/runner/work" }, runId)).toBeNull();
    }
    expect(sshRunStopRecordPath({ remoteWorkspacePath: "  " }, "run-1")).toBeNull();
  });

  it("reads the check's answer and treats anything else as unknown", () => {
    expect(parseSshRunStopState("PAPERCLIP_RUN_STOP=stopped\n")).toBe("stopped");
    expect(parseSshRunStopState("motd line\nPAPERCLIP_RUN_STOP=running\r\n")).toBe("running");
    expect(parseSshRunStopState("PAPERCLIP_RUN_STOP=unknown\n")).toBe("unknown");
    expect(parseSshRunStopState("PAPERCLIP_RUN_STOP=destroyed\n")).toBe("unknown");
    expect(parseSshRunStopState("stopped\n")).toBe("unknown");
    expect(parseSshRunStopState("")).toBe("unknown");
  });

  it("writes the shell's own process id, in every shell a host's /bin/sh can be", async () => {
    for (const shell of await availableShells()) {
      const runtimeDir = path.join(await mkdtemp(path.join(scratch, "record-")), ".paperclip-runtime");
      const record = path.join(runtimeDir, "run-stop", "run-1");
      const step = buildSshRunStopRecordStep(record);
      await expect(execFileAsync(shell, ["-n", "-c", step])).resolves.toBeDefined();
      // The step sits in an `&&` chain in front of the command, like on a host.
      const { stdout } = await execFileAsync(shell, ["-c", `umask 022; true && ${step} && echo "$$"`]);
      expect((await readFile(record, "utf8")).trim(), shell).toBe(stdout.trim());
      // The record and its directory are private; the runtime directory the
      // step may have to create keeps the ordinary mode.
      expect((await stat(record)).mode & 0o077, shell).toBe(0);
      expect((await stat(path.dirname(record))).mode & 0o077, shell).toBe(0);
      expect((await stat(runtimeDir)).mode & 0o777, shell).toBe(0o755);

      // A later start of the same run replaces the record.
      await writeFile(record, "4242\n");
      const again = await execFileAsync(shell, ["-c", `true && ${step} && echo "$$"`]);
      expect((await readFile(record, "utf8")).trim(), shell).toBe(again.stdout.trim());
    }
  });

  it("still starts the command when the record cannot be written", async () => {
    const blocked = path.join(await mkdtemp(path.join(scratch, "blocked-")), "not-a-directory");
    await writeFile(blocked, "");
    for (const shell of await availableShells()) {
      const step = buildSshRunStopRecordStep(path.join(blocked, "run-stop", "run-1"));
      const { stdout } = await execFileAsync(shell, ["-c", `true && ${step} && echo started`]);
      expect(stdout.trim(), shell).toBe("started");
    }
  });

  it("removes records older than the retention when a run starts, and no younger one", async () => {
    const dir = path.join(await mkdtemp(path.join(scratch, "prune-")), "run-stop");
    await mkdir(dir, { recursive: true });
    const old = path.join(dir, "old-run");
    const recent = path.join(dir, "recent-run");
    await writeFile(old, "4242\n");
    await writeFile(recent, "4243\n");
    const days = (count: number) => new Date(Date.now() - count * 24 * 60 * 60 * 1000);
    await utimes(old, days(5), days(5));
    await utimes(recent, days(1), days(1));

    await execFileAsync("/bin/sh", ["-c", `${buildSshRunStopRecordStep(path.join(dir, "new-run"))} && true`]);

    expect(await exists(old)).toBe(false);
    expect(await exists(recent)).toBe(true);
    expect(await exists(path.join(dir, "new-run"))).toBe(true);
  });

  it("says running while the recorded process lives, and stopped once it has ended", async () => {
    for (const shell of await availableShells()) {
      const record = path.join(await mkdtemp(path.join(scratch, "check-")), "run-1");
      const sleeper = spawn("sleep", ["120"], { stdio: "ignore" });
      children.add(sleeper);
      await writeFile(record, `${sleeper.pid}\n`);
      const check = (waitSeconds: number) => execFileAsync(shell, ["-c", buildSshRunStopCheckScript(record, waitSeconds)])
        .then(({ stdout }) => parseSshRunStopState(stdout));
      await expect(execFileAsync(shell, ["-n", "-c", buildSshRunStopCheckScript(record, 5)])).resolves.toBeDefined();

      expect(await check(0), shell).toBe("running");
      expect(await exists(record), shell).toBe(true);
      expect(isAlive(sleeper.pid!), `${shell}: the check signals nothing`).toBe(true);

      // It ends while the check waits for it.
      const waiting = check(20);
      const ended = new Promise((resolve) => sleeper.once("exit", resolve));
      setTimeout(() => sleeper.kill("SIGKILL"), 1_500);
      await ended;
      expect(await waiting, shell).toBe("stopped");
      // The record's work is done once the stop is confirmed.
      expect(await exists(record), shell).toBe(false);
    }
  }, TEST_TIMEOUT_MS);

  it("proves nothing from a missing or unusable record", async () => {
    const dir = await mkdtemp(path.join(scratch, "unusable-"));
    const record = path.join(dir, "run-1");
    for (const shell of await availableShells()) {
      const check = () => execFileAsync(shell, ["-c", buildSshRunStopCheckScript(record, 0)])
        .then(({ stdout }) => parseSshRunStopState(stdout));
      await rm(record, { force: true });
      expect(await check(), `${shell}: missing`).toBe("unknown");
      // Empty, not a number, a signed number, init, a zero-led or absurdly long number.
      for (const content of ["", "\n", "not-a-pid\n", "-1\n", "1\n", "0\n", "007\n", "12345678901\n", "12;rm -rf x\n"]) {
        await writeFile(record, content);
        expect(await check(), `${shell}: ${JSON.stringify(content)}`).toBe("unknown");
        expect(await exists(record), `${shell}: an unusable record is left alone`).toBe(true);
      }
    }
  });

  it("asks for the record only for an SSH process whose caller acts on the stop", async () => {
    const run = vi.spyOn(serverUtils, "runChildProcess").mockResolvedValue({
      exitCode: 0, signal: null, timedOut: false, stdout: "", stderr: "", pid: 12, startedAt: "now",
    });
    const spec = { host: "runner.invalid", port: 22, username: "runner", remoteWorkspacePath: "/home/runner/work",
      remoteCwd: "/home/runner/work/.paperclip-runtime/runs/run-1/workspace", privateKey: null, knownHosts: null, strictHostKeyChecking: true };
    const ssh = { kind: "remote" as const, transport: "ssh" as const, remoteCwd: spec.remoteCwd, spec };
    const options = { cwd: "/tmp", env: {}, timeoutSec: 1, graceSec: 1, onLog: async () => {} };

    await runAdapterExecutionTargetProcess("run-1", ssh, "provider", [], { ...options, onProcessStopped: () => {} });
    await runAdapterExecutionTargetProcess("run-1", ssh, "provider", [], options);
    await runAdapterExecutionTargetProcess("run-1", null, "provider", [], { ...options, onProcessStopped: () => {} });

    expect(run.mock.calls.map((call) => call[3].remoteStopRecordPath)).toEqual([
      "/home/runner/work/.paperclip-runtime/run-stop/run-1",
      undefined,
      undefined,
    ]);
  });
});

describe("SSH run stop record on a host", () => {
  let rootDir = "";
  let fixture: SshEnvLabFixtureState | null = null;
  let config: Awaited<ReturnType<typeof buildSshEnvLabFixtureConfig>> | null = null;
  const children = new Set<ChildProcess>();
  const pids = new Set<number>();

  beforeAll(async () => {
    const support = await getSshEnvLabSupport();
    if (!support.supported) {
      console.warn(`Skipping SSH run stop record host tests: ${support.reason ?? "unsupported environment"}`);
      return;
    }
    rootDir = await mkdtemp(path.join(os.tmpdir(), "paperclip-ssh-run-stop-host-"));
    fixture = await startSshEnvLabFixture({ statePath: path.join(rootDir, "state.json") });
    config = await buildSshEnvLabFixtureConfig(fixture);
  }, TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (rootDir) {
      await stopSshEnvLabFixture(path.join(rootDir, "state.json")).catch(() => undefined);
      await rm(rootDir, { recursive: true, force: true });
    }
  });

  afterEach(() => {
    for (const child of children) child.kill("SIGKILL");
    children.clear();
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already gone, which is what the tests assert.
      }
    }
    pids.clear();
  });

  // Runs `script` the way an agent command runs over SSH, with a stop record.
  async function startRun(runId: string, script: string) {
    const dir = await mkdtemp(path.join(rootDir, "run-"));
    const recordPath = sshRunStopRecordPath(config!, runId)!;
    const target = await buildSshSpawnTarget({
      spec: { ...config!, remoteCwd: dir },
      command: "/bin/sh",
      args: ["-c", script],
      env: {},
      stopRecordPath: recordPath,
    });
    const child = spawn(target.command, target.args, { stdio: ["pipe", "pipe", "pipe"] });
    children.add(child);
    let stdout = "";
    child.stdout!.on("data", (chunk) => {
      stdout += String(chunk);
    });
    const closed = new Promise<number | null>((resolve) => child.on("close", (code) => resolve(code)));
    void closed.then(() => target.cleanup());
    const rootPid = async () => {
      const file = path.join(dir, "root.pid");
      await waitFor(async () => (await readFile(file, "utf8").catch(() => "")).endsWith("\n"), 15_000, "root.pid");
      const pid = Number((await readFile(file, "utf8")).trim());
      pids.add(pid);
      return pid;
    };
    return { child, closed, recordPath, rootPid, drop: () => child.kill("SIGKILL"), stdout: () => stdout };
  }

  it("keeps a normal run's input, output and exit code, and records the command's own process id", async (ctx) => {
    if (!config) return ctx.skip();
    const run = await startRun("normal-run", "echo $$ > root.pid; cat; exit 7");
    run.child.stdin!.end("prompt over stdin");

    await expect(run.closed).resolves.toBe(7);

    expect(run.stdout()).toBe("prompt over stdin");
    expect(Number((await readFile(run.recordPath, "utf8")).trim())).toBe(await run.rootPid());
    // A clean exit already is the proof; asked anyway, the host agrees.
    expect(await confirmSshRunStopped(config, { recordPath: run.recordPath, waitSeconds: 0 })).toBe("stopped");
  }, TEST_TIMEOUT_MS);

  it("confirms the stop only after the process on the host has ended, not when the connection drops", async (ctx) => {
    if (!config) return ctx.skip();
    const run = await startRun("dropped-run", "echo $$ > root.pid; while :; do sleep 1; done");
    const root = await run.rootPid();
    expect(Number((await readFile(run.recordPath, "utf8")).trim())).toBe(root);

    run.drop();
    await run.closed;

    // The client is gone; the command has no PTY and runs on.
    expect(isAlive(root)).toBe(true);
    expect(await confirmSshRunStopped(config, { recordPath: run.recordPath, waitSeconds: 0 })).toBe("running");
    expect(isAlive(root)).toBe(true);

    // The run guard ends it; the check waits for exactly that.
    expect(await confirmSshRunStopped(config, { recordPath: run.recordPath, waitSeconds: STOP_WAIT_SECONDS })).toBe("stopped");
    expect(isAlive(root)).toBe(false);
    expect(await exists(run.recordPath)).toBe(false);
    // The record is gone, so a second question has nothing to go by.
    expect(await confirmSshRunStopped(config, { recordPath: run.recordPath, waitSeconds: 0 })).toBe("unknown");
  }, TEST_TIMEOUT_MS);

  it("answers unknown when the host cannot be reached", async (ctx) => {
    if (!config) return ctx.skip();
    const unreachable = { ...config, port: 1 };
    expect(await confirmSshRunStopped(unreachable, { recordPath: sshRunStopRecordPath(config, "any-run")!, waitSeconds: 0 })).toBe("unknown");
  }, TEST_TIMEOUT_MS);
});
