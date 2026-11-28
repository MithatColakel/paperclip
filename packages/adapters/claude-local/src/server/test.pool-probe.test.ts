// Fork: the adapter Test of an agent that carries a pool account's credential
// (`PAPERCLIP_AI_CREDENTIAL_REF`) on an SSH host. The server's first-run check
// puts the credential and the marker into the probe's env
// (`server/src/services/pool-account-probe.ts`); the adapter must then keep the
// host user's own settings, stored login and profile exports away from it.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdapterExecutionTarget } from "@paperclipai/adapter-utils/execution-target";

const {
  ensureAdapterExecutionTargetDirectory,
  ensureAdapterExecutionTargetCommandResolvable,
  maybeRunSandboxInstallCommand,
  runAdapterExecutionTargetProcess,
  runAdapterExecutionTargetShellCommand,
  resolveAdapterExecutionTargetCwd,
} = vi.hoisted(() => ({
  ensureAdapterExecutionTargetDirectory: vi.fn(async () => {}),
  ensureAdapterExecutionTargetCommandResolvable: vi.fn(async () => {}),
  maybeRunSandboxInstallCommand: vi.fn(async () => null),
  runAdapterExecutionTargetProcess: vi.fn(),
  runAdapterExecutionTargetShellCommand: vi.fn(async () => ({
    exitCode: 0, signal: null, timedOut: false, stdout: "", stderr: "", pid: 1, startedAt: new Date().toISOString(),
  })),
  resolveAdapterExecutionTargetCwd: vi.fn(() => "/home/agent/paperclip-workspace"),
}));

vi.mock("@paperclipai/adapter-utils/execution-target", async () => {
  const actual = await vi.importActual<typeof import("@paperclipai/adapter-utils/execution-target")>(
    "@paperclipai/adapter-utils/execution-target",
  );
  return {
    ...actual,
    ensureAdapterExecutionTargetDirectory,
    ensureAdapterExecutionTargetCommandResolvable,
    maybeRunSandboxInstallCommand,
    runAdapterExecutionTargetProcess,
    runAdapterExecutionTargetShellCommand,
    resolveAdapterExecutionTargetCwd,
  };
});

import { testEnvironment } from "./test.js";
import {
  AI_CREDENTIAL_REF_ENV_KEY,
  POOL_RUN_SSH_UNSET_ENV_KEYS,
  POOL_RUN_SSH_UNSET_ENV_PATTERNS,
  sshPoolClaudeConfigDir,
  sshPoolClaudeProbeConfigDir,
} from "./ai-credential-ref.js";
import { buildRemoteClaudeProbeConfigCommand } from "./claude-config.js";
import { resetClaudeCliCapabilitiesCacheForTests } from "./cli-capabilities.js";

const REMOTE_WORKSPACE = "/home/agent/paperclip-workspace";
const CREDENTIAL_REF = "0123456789abcdef";
const TOKEN = "sk-ant-oat01-pool-fixture-token";
const PROBE_DIR = `${REMOTE_WORKSPACE}/.paperclip-runtime/claude/config-${CREDENTIAL_REF}-probe`;

const sshTarget: AdapterExecutionTarget = {
  kind: "remote",
  transport: "ssh",
  remoteCwd: REMOTE_WORKSPACE,
  spec: {
    host: "ssh.example.test",
    port: 22,
    username: "agent",
    remoteCwd: REMOTE_WORKSPACE,
    remoteWorkspacePath: REMOTE_WORKSPACE,
    privateKey: null,
    knownHosts: null,
    strictHostKeyChecking: true,
  },
};

const response = { signal: null, timedOut: false, pid: 123, startedAt: new Date().toISOString(), stderr: "" };
const helloStdout = [
  '{"type":"system","subtype":"init","cwd":"/home/agent/paperclip-workspace","session_id":"abc","tools":["Bash","Read"]}',
  JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "hello", session_id: "abc" }),
].join("\n");

type ProcessCall = [string, AdapterExecutionTarget, string, string[], { env: Record<string, string>; remoteEnvOptions?: unknown }];
type ShellCall = [string, AdapterExecutionTarget, string, { env: Record<string, string>; cwd: string }];

function versionThenHello() {
  runAdapterExecutionTargetProcess
    .mockResolvedValueOnce({ ...response, exitCode: 0, stdout: "2.1.300 (Claude Code)\n" })
    .mockResolvedValueOnce({ ...response, exitCode: 0, stdout: helloStdout });
}

function helloCall(): ProcessCall | undefined {
  return (runAdapterExecutionTargetProcess.mock.calls as unknown as ProcessCall[]).find((call) => call[3]?.includes("--print"));
}

function run(env: Record<string, string>) {
  return testEnvironment({
    companyId: "company-1",
    adapterType: "claude_local",
    config: { engine: "cli", command: "claude", model: "claude-opus-5-5", env },
    executionTarget: sshTarget,
    environmentName: "Runner",
  });
}

afterEach(() => {
  vi.clearAllMocks();
  runAdapterExecutionTargetProcess.mockReset();
  resetClaudeCliCapabilitiesCacheForTests();
});

describe("pool account probe on an SSH host", () => {
  it("names a probe directory next to the account's run directory", () => {
    const runDir = sshPoolClaudeConfigDir({ remoteWorkspacePath: REMOTE_WORKSPACE, deviceMode: false, credentialRef: CREDENTIAL_REF });
    expect(sshPoolClaudeProbeConfigDir({ remoteWorkspacePath: REMOTE_WORKSPACE, credentialRef: CREDENTIAL_REF })).toBe(PROBE_DIR);
    expect(PROBE_DIR).toBe(`${runDir}-probe`);
    expect(PROBE_DIR).not.toBe(runDir);
  });

  it("builds a command that empties the probe directory before it is used", () => {
    expect(buildRemoteClaudeProbeConfigCommand(PROBE_DIR)).toBe(
      `rm -rf '${PROBE_DIR}' && mkdir -p '${PROBE_DIR}' && chmod 700 '${PROBE_DIR}'`,
    );
    // A path with a quote stays one shell word.
    expect(buildRemoteClaudeProbeConfigCommand("/tmp/it's")).toContain(`'/tmp/it'"'"'s'`);
  });

  it("runs the hello probe in the account's own empty config directory and unsets the profile's routing keys", async () => {
    versionThenHello();

    const result = await run({
      CLAUDE_CODE_OAUTH_TOKEN: TOKEN,
      ANTHROPIC_API_KEY: "",
      ANTHROPIC_AUTH_TOKEN: "",
      [AI_CREDENTIAL_REF_ENV_KEY]: CREDENTIAL_REF,
      // With the marker, the account's directory wins over an explicit one.
      CLAUDE_CONFIG_DIR: "/home/agent/.claude",
    });

    expect(result.status).toBe("pass");
    expect(result.checks).toContainEqual(expect.objectContaining({ code: "claude_hello_probe_passed" }));
    expect(result.checks).toContainEqual(expect.objectContaining({ code: "claude_managed_config_dir", detail: PROBE_DIR }));

    // The directory is emptied by one command that receives no env at all.
    expect(runAdapterExecutionTargetShellCommand).toHaveBeenCalledTimes(1);
    const shell = (runAdapterExecutionTargetShellCommand.mock.calls as unknown as ShellCall[])[0]!;
    expect(shell[2]).toBe(buildRemoteClaudeProbeConfigCommand(PROBE_DIR));
    expect(shell[3].env).toEqual({});

    const hello = helloCall();
    expect(hello).toBeDefined();
    expect(hello![4].env.CLAUDE_CONFIG_DIR).toBe(PROBE_DIR);
    expect(hello![4].env.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN);
    expect(hello![4].remoteEnvOptions).toEqual({
      unsetEnvKeys: POOL_RUN_SSH_UNSET_ENV_KEYS,
      unsetEnvPatterns: POOL_RUN_SSH_UNSET_ENV_PATTERNS,
    });
    // The credential is in the probe's env only: no check carries it.
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it("does not run the hello probe when the probe directory cannot be prepared", async () => {
    runAdapterExecutionTargetShellCommand.mockRejectedValueOnce(new Error(`ssh failed for ${TOKEN}`));
    runAdapterExecutionTargetProcess.mockResolvedValue({ ...response, exitCode: 0, stdout: "2.1.300 (Claude Code)\n" });

    const result = await run({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN, [AI_CREDENTIAL_REF_ENV_KEY]: CREDENTIAL_REF });

    expect(result.status).toBe("fail");
    expect(result.checks).toContainEqual(expect.objectContaining({ code: "claude_managed_config_dir_failed", level: "error" }));
    expect(helloCall()).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it("leaves a probe without the marker as it was: no directory, no unset list", async () => {
    versionThenHello();

    const result = await run({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN });

    expect(result.status).toBe("pass");
    expect(runAdapterExecutionTargetShellCommand).not.toHaveBeenCalled();
    const hello = helloCall();
    expect(hello![4].env.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(hello![4].remoteEnvOptions).toBeUndefined();
  });

  it("ignores a malformed marker", async () => {
    versionThenHello();

    await run({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN, [AI_CREDENTIAL_REF_ENV_KEY]: "../../etc" });

    expect(runAdapterExecutionTargetShellCommand).not.toHaveBeenCalled();
    expect(helloCall()![4].remoteEnvOptions).toBeUndefined();
  });
});
