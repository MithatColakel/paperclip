import { randomUUID } from "node:crypto";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { constants as fsConstants, createReadStream, createWriteStream, promises as fs } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Transform, type Readable } from "node:stream";
import type { CommandManagedRuntimeRunner } from "./command-managed-runtime.js";
import {
  createUnrelatedHistoryGraftCommit,
  disposeGitWorkspaceSnapshot,
  GIT_SYNC_COMMIT_IDENTITY_ARGS,
  PROJECT_REPOSITORIES_DIR,
  readGitWorkspaceSnapshot,
  readSanitizedOriginRemoteUrl,
  type GitWorkspaceSnapshot,
} from "./git-workspace-sync.js";
import type { RunProcessResult } from "./server-utils.js";
import { isSensitiveEnvKey } from "./sensitive-env.js";
import type { DirectorySnapshot } from "./workspace-restore-merge.js";
import { mergeDirectoryWithBaseline } from "./workspace-restore-merge.js";
import { workspacePaths } from "./workspace-manifest.js";
import {
  createRuntimeProgressReporter,
  type RuntimeProgressDirection,
  type RuntimeProgressPhase,
  type RuntimeProgressSink,
} from "./runtime-progress.js";

export interface SshConnectionConfig {
  host: string;
  port: number;
  username: string;
  remoteWorkspacePath: string;
  privateKey: string | null;
  knownHosts: string | null;
  strictHostKeyChecking: boolean;
}

export interface SshCommandResult {
  stdout: string;
  stderr: string;
}

export interface SshRemoteExecutionSpec extends SshConnectionConfig {
  remoteCwd: string;
}

/**
 * How a remote command receives its environment. Only values under a short
 * list of known non-secret names (`SSH_INLINE_ENV_KEYS`: system settings such
 * as PATH and HOME, and Paperclip's run identifiers) ride the ssh command
 * line. Every other value is staged: a separate ssh call writes it over stdin
 * into a 0600 file, which the command sources after the login profiles and
 * removes before it starts. A secret can be bound to any name, so a value is
 * never judged by a name that merely does not look secret.
 */
export interface SshRemoteEnvOptions {
  /**
   * More keys to stage even when their name is on the non-secret list. Keys
   * matching `SENSITIVE_ENV_KEY` (sensitive-env.ts) and every name off that
   * list are always staged.
   */
  secretEnvKeys?: readonly string[] | null;
  /**
   * Keys to unset after the login profiles are sourced, so a value a profile
   * exports never reaches the command. The command's own env still wins.
   */
  unsetEnvKeys?: readonly string[] | null;
  /**
   * Like `unsetEnvKeys`, for whole families of names that no fixed list can
   * know in advance: every exported name that matches one of these shell
   * globs is unset. A glob holds letters, digits, underscores, `*`, and
   * bracket classes of letters, digits and underscores (`[Hh]`), and it must
   * name at least one character besides `*`.
   */
  unsetEnvPatterns?: readonly string[] | null;
}

// Fork: the env names whose values may ride the ssh command line, which every
// local user can list (as can every user on the host while the login
// profiles run): system settings and Paperclip's run identifiers, none of
// them secret. Every other value is staged, because a company secret bound to
// DATABASE_URL or GH_PAT does not look secret by its name.
const SSH_INLINE_ENV_KEYS: ReadonlySet<string> = new Set([
  "PATH", "HOME", "PWD", "SHELL", "USER", "LOGNAME", "TERM", "LANG", "LANGUAGE", "TZ", "TMPDIR", "NVM_DIR",
  "NODE_OPTIONS", "NODE_PATH",
  "CLAUDE_CONFIG_DIR",
  "PAPERCLIP_RUN_ID", "PAPERCLIP_AGENT_ID", "PAPERCLIP_COMPANY_ID", "PAPERCLIP_TASK_ID",
  "PAPERCLIP_WAKE_REASON", "PAPERCLIP_WAKE_COMMENT_ID", "PAPERCLIP_APPROVAL_ID", "PAPERCLIP_APPROVAL_STATUS",
  "PAPERCLIP_LINKED_ISSUE_IDS", "PAPERCLIP_AI_CREDENTIAL_REF",
]);
const SSH_INLINE_ENV_KEY_PREFIXES = ["LC_", "XDG_"] as const;

/** True when a value may ride the ssh command line: a known non-secret name that does not look secret. */
function isSshInlineEnvKey(key: string): boolean {
  if (isSensitiveEnvKey(key)) return false;
  return SSH_INLINE_ENV_KEYS.has(key) || SSH_INLINE_ENV_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * Lets a caller expose an in-flight transfer process (for example to the run's
 * cancellation registry) for as long as the transfer runs. The returned
 * function unregisters it.
 */
export type SshTransferProcessRegistrar = (child: ChildProcess) => () => void;

export function createSshCommandManagedRuntimeRunner(input: {
  spec: SshRemoteExecutionSpec;
  defaultCwd?: string | null;
  maxBufferBytes?: number | null;
}): CommandManagedRuntimeRunner {
  const defaultCwd = input.defaultCwd?.trim() || input.spec.remoteCwd;
  const maxBufferBytes =
    typeof input.maxBufferBytes === "number" && Number.isFinite(input.maxBufferBytes) && input.maxBufferBytes > 0
      ? Math.trunc(input.maxBufferBytes)
      : 1024 * 1024;

  return {
    execute: async (commandInput): Promise<RunProcessResult> => {
      const startedAt = new Date().toISOString();
      const command = commandInput.command.trim();
      const args = commandInput.args ?? [];
      const cwd = commandInput.cwd?.trim() || defaultCwd;
      const allEnvEntries = Object.entries(commandInput.env ?? {})
        .filter((entry): entry is [string, string] => typeof entry[1] === "string");
      for (const [key] of allEnvEntries) {
        if (!isValidShellEnvKey(key)) {
          throw new Error(`Invalid SSH environment variable key: ${key}`);
        }
      }
      // Values go through runSshCommand's staged env file instead of the
      // command string, which the ssh argv carries; only known non-secret
      // names stay in the command string (SSH_INLINE_ENV_KEYS).
      const secretEnv = Object.fromEntries(allEnvEntries.filter(([key]) => !isSshInlineEnvKey(key)));
      const envEntries = allEnvEntries.filter(([key]) => isSshInlineEnvKey(key));
      const envPrefix = envEntries.length > 0
        ? `env ${envEntries.map(([key, value]) => shellQuote(`${key}=${value}`)).join(" ")} `
        : "";
      const commandScript = `exec ${envPrefix}${[shellQuote(command), ...args.map((arg) => shellQuote(arg))].join(" ")}`;
      const remoteCommand = `cd ${shellQuote(cwd)} && ${commandScript}`;

      try {
        const result = await runSshCommand(input.spec, remoteCommand, {
          stdin: commandInput.stdin,
          timeoutMs: commandInput.timeoutMs,
          maxBuffer: maxBufferBytes,
          ...(Object.keys(secretEnv).length > 0 ? { env: secretEnv } : {}),
        });
        if (result.stdout) await commandInput.onLog?.("stdout", result.stdout);
        if (result.stderr) await commandInput.onLog?.("stderr", result.stderr);
        return {
          exitCode: 0,
          signal: null,
          timedOut: false,
          stdout: result.stdout,
          stderr: result.stderr,
          pid: null,
          startedAt,
        };
      } catch (error) {
        const failure = error as {
          stdout?: unknown;
          stderr?: unknown;
          code?: unknown;
          signal?: unknown;
          killed?: unknown;
        };
        const stdout = typeof failure.stdout === "string" ? failure.stdout : "";
        const stderr = typeof failure.stderr === "string"
          ? failure.stderr
          : error instanceof Error
            ? error.message
            : String(error);
        if (stdout) await commandInput.onLog?.("stdout", stdout);
        if (stderr) await commandInput.onLog?.("stderr", stderr);
        return {
          exitCode: typeof failure.code === "number" ? failure.code : null,
          signal: typeof failure.signal === "string" ? failure.signal : null,
          timedOut: failure.killed === true,
          stdout,
          stderr,
          pid: null,
          startedAt,
        };
      }
    },
  };
}

export interface SshEnvLabSupport {
  supported: boolean;
  reason: string | null;
}

export interface SshEnvLabFixtureState {
  kind: "ssh_openbsd";
  bindHost: string;
  host: string;
  port: number;
  username: string;
  rootDir: string;
  workspaceDir: string;
  statePath: string;
  pid: number;
  createdAt: string;
  clientPrivateKeyPath: string;
  clientPublicKeyPath: string;
  hostPrivateKeyPath: string;
  hostPublicKeyPath: string;
  authorizedKeysPath: string;
  knownHostsPath: string;
  sshdConfigPath: string;
  sshdLogPath: string;
}

interface LocalGitWorkspaceSnapshot {
  headCommit: string;
  branchName: string | null;
  deletedPaths: string[];
}

export function shellQuote(value: string) {
  return `'${value.replace(/'/g, `'\"'\"'`)}'`;
}

function isValidShellEnvKey(value: string) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(value);
}

export function parseSshRemoteExecutionSpec(value: unknown): SshRemoteExecutionSpec | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const parsed = value as Record<string, unknown>;
  const host = typeof parsed.host === "string" ? parsed.host.trim() : "";
  const username = typeof parsed.username === "string" ? parsed.username.trim() : "";
  const remoteCwd = typeof parsed.remoteCwd === "string" ? parsed.remoteCwd.trim() : "";
  const portValue = typeof parsed.port === "number" ? parsed.port : Number(parsed.port);
  if (!host || !username || !remoteCwd || !Number.isInteger(portValue) || portValue < 1 || portValue > 65535) {
    return null;
  }

  return {
    host,
    port: portValue,
    username,
    remoteCwd,
    remoteWorkspacePath:
      typeof parsed.remoteWorkspacePath === "string" && parsed.remoteWorkspacePath.trim().length > 0
        ? parsed.remoteWorkspacePath.trim()
        : remoteCwd,
    privateKey: typeof parsed.privateKey === "string" && parsed.privateKey.length > 0 ? parsed.privateKey : null,
    knownHosts: typeof parsed.knownHosts === "string" && parsed.knownHosts.length > 0 ? parsed.knownHosts : null,
    strictHostKeyChecking:
      typeof parsed.strictHostKeyChecking === "boolean" ? parsed.strictHostKeyChecking : true,
  };
}

async function execFileText(
  file: string,
  args: string[],
  options: {
    timeout?: number;
    maxBuffer?: number;
  } = {},
): Promise<SshCommandResult> {
  return await new Promise<SshCommandResult>((resolve, reject) => {
    execFile(
      file,
      args,
      {
        timeout: options.timeout ?? 15_000,
        maxBuffer: options.maxBuffer ?? 1024 * 128,
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(Object.assign(error, { stdout: stdout ?? "", stderr: stderr ?? "" }));
          return;
        }
        resolve({
          stdout: stdout ?? "",
          stderr: stderr ?? "",
        });
      },
    );
  });
}

async function spawnText(
  file: string,
  args: string[],
  options: {
    stdin?: string;
    timeout?: number;
    maxBuffer?: number;
  } = {},
): Promise<SshCommandResult> {
  return await new Promise<SshCommandResult>((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: [options.stdin != null ? "pipe" : "ignore", "pipe", "pipe"],
    });

    const maxBuffer = options.maxBuffer ?? 1024 * 128;
    let stdout = "";
    let stderr = "";
    let settled = false;
    let timedOut = false;

    const finishReject = (error: Error & { stdout?: string; stderr?: string; code?: number | null; killed?: boolean }) => {
      if (settled) return;
      settled = true;
      error.stdout = stdout;
      error.stderr = stderr;
      error.killed = timedOut;
      reject(error);
    };

    const append = (
      streamName: "stdout" | "stderr",
      chunk: unknown,
    ) => {
      const text = String(chunk);
      if (streamName === "stdout") {
        stdout += text;
      } else {
        stderr += text;
      }
      if (Buffer.byteLength(stdout, "utf8") > maxBuffer || Buffer.byteLength(stderr, "utf8") > maxBuffer) {
        child.kill("SIGTERM");
        finishReject(Object.assign(new Error(`Process output exceeded maxBuffer of ${maxBuffer} bytes.`), {
          code: null,
        }));
      }
    };

    let killEscalation: NodeJS.Timeout | null = null;
    const timeout = options.timeout && options.timeout > 0
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGTERM");
          // Escalate to SIGKILL after a 5s grace window so a hung remote
          // command that ignores SIGTERM cannot keep the child alive
          // indefinitely.
          killEscalation = setTimeout(() => {
            try {
              child.kill("SIGKILL");
            } catch {
              // child may have already exited between the SIGTERM and the
              // escalation — that's fine.
            }
          }, 5_000);
          killEscalation.unref?.();
        }, options.timeout)
      : null;

    const clearTimers = () => {
      if (timeout) clearTimeout(timeout);
      if (killEscalation) clearTimeout(killEscalation);
    };

    child.stdout?.on("data", (chunk) => {
      append("stdout", chunk);
    });
    child.stderr?.on("data", (chunk) => {
      append("stderr", chunk);
    });

    child.on("error", (error) => {
      clearTimers();
      finishReject(Object.assign(error, { code: null }));
    });

    child.on("close", (code, signal) => {
      clearTimers();
      if (settled) return;
      settled = true;
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(Object.assign(new Error(stderr.trim() || stdout.trim() || `Process exited with code ${code ?? -1}`), {
        stdout,
        stderr,
        code,
        signal,
        killed: timedOut,
      }));
    });

    if (options.stdin != null && child.stdin) {
      // A remote that exits before reading stdin turns this write into EPIPE.
      // The close handler reports the exit; an unheard stream error would
      // crash the whole host process instead.
      child.stdin.on("error", () => undefined);
      child.stdin.end(options.stdin);
    }
  });
}

async function runLocalGit(
  localDir: string,
  args: string[],
  options: {
    timeout?: number;
    maxBuffer?: number;
  } = {},
): Promise<SshCommandResult> {
  return await execFileText("git", ["-C", localDir, ...args], options);
}

async function commandExists(command: string): Promise<boolean> {
  return (await resolveCommandPath(command)) !== null;
}

async function resolveCommandPath(command: string): Promise<string | null> {
  try {
    const result = await execFileText("sh", ["-c", `command -v ${shellQuote(command)}`], {
      timeout: 5_000,
      maxBuffer: 8 * 1024,
    });
    const resolved = result.stdout.trim().split("\n")[0]?.trim() ?? "";
    return resolved.length > 0 ? resolved : null;
  } catch {
    return null;
  }
}

async function withTempFile(
  prefix: string,
  contents: string,
  mode: number,
): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  const filePath = path.join(dir, "payload");
  const normalizedContents = contents.endsWith("\n") ? contents : `${contents}\n`;
  await fs.writeFile(filePath, normalizedContents, { mode, encoding: "utf8" });
  return {
    path: filePath,
    cleanup: async () => {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    },
  };
}

async function createSshAuthArgs(
  config: Pick<SshConnectionConfig, "privateKey" | "knownHosts" | "strictHostKeyChecking">,
): Promise<{ args: string[]; cleanup: () => Promise<void> }> {
  const tempFiles: Array<() => Promise<void>> = [];
  const sshArgs = [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=10",
    // Detect a dead tunnel in about a minute instead of hanging a transfer
    // until the TCP stack gives up.
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=4",
    "-o",
    `StrictHostKeyChecking=${config.strictHostKeyChecking ? "yes" : "no"}`,
  ];

  if (config.strictHostKeyChecking) {
    if (config.knownHosts) {
      const knownHosts = await withTempFile("paperclip-ssh-known-hosts-", config.knownHosts, 0o600);
      tempFiles.push(knownHosts.cleanup);
      sshArgs.push("-o", `UserKnownHostsFile=${knownHosts.path}`);
    }
  } else {
    sshArgs.push("-o", "UserKnownHostsFile=/dev/null");
  }

  if (config.privateKey) {
    const privateKey = await withTempFile("paperclip-ssh-key-", config.privateKey, 0o600);
    tempFiles.push(privateKey.cleanup);
    sshArgs.push("-i", privateKey.path);
  }

  return {
    args: sshArgs,
    cleanup: async () => {
      await Promise.all(tempFiles.map((cleanup) => cleanup()));
    },
  };
}

function tarExcludeArgs(exclude: string[] | undefined): string[] {
  const combined = ["._*", ...(exclude ?? [])];
  return combined.flatMap((entry) => ["--exclude", entry]);
}

// Escapes a literal path for a tar exclude pattern (GNU tar and bsdtar both
// treat `*`, `?`, `[` and `\` as wildcard syntax in exclusions).
function escapeTarExcludePattern(entry: string): string {
  return entry.replace(/\\/g, "\\\\").replace(/([*?[])/g, "\\$1");
}

// One exclude pattern per line for `tar -X`. Literal paths can be numerous
// (every git-ignored path of a workspace), so they travel in a file instead of
// the command line. A path containing a newline cannot be expressed this way
// and is dropped.
function tarExcludeFileContents(literalPaths: readonly string[]): string {
  return literalPaths
    .filter((entry) => entry.length > 0 && !entry.includes("\n"))
    .map(escapeTarExcludePattern)
    .join("\n");
}

function tarSpawnEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    // Prevent macOS bsdtar from emitting AppleDouble metadata files like ._README.md.
    COPYFILE_DISABLE: "1",
  };
}

// Converts a tar `--exclude` pattern into a regexp for the local-size estimate.
// We only need approximate fidelity here (the estimate feeds a clamped percent),
// so we support the literal names and `*`/`?` globs used in practice.
function tarPatternToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]");
  return new RegExp(`^${escaped}$`);
}

// Walks `localDir` summing regular-file sizes, mirroring tar's `--exclude`
// handling (plus the implicit `._*`) and `followSymlinks` so the to-ssh upload
// can report an estimated total before tar finishes producing the stream.
async function estimateLocalDirSize(input: {
  localDir: string;
  exclude?: string[];
  excludeLiterals?: readonly string[];
  followSymlinks?: boolean;
}): Promise<number> {
  const regexes = ["._*", ...(input.exclude ?? [])].map(tarPatternToRegExp);
  const literals = new Set(input.excludeLiterals ?? []);
  const isExcluded = (relPath: string, base: string) =>
    literals.has(relPath) || regexes.some((regex) => regex.test(relPath) || regex.test(base));

  let total = 0;
  const walk = async (dir: string, relative: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const entryRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (isExcluded(entryRelative, entry.name)) continue;
      const full = path.join(dir, entry.name);
      const stats = await (input.followSymlinks ? fs.stat(full) : fs.lstat(full)).catch(() => null);
      if (!stats) continue;
      if (stats.isDirectory()) {
        await walk(full, entryRelative);
      } else if (stats.isFile()) {
        total += stats.size;
      }
    }
  };
  await walk(input.localDir, "");
  return total;
}

// Best-effort remote size probe for the from-ssh restore. `du -sk` is POSIX and
// available on the BSD/Linux remotes we target; it over-counts (block-rounded,
// includes excluded dirs) which keeps the reported percent safely below 100
// until the stream actually closes. Returns null when unavailable so the caller
// falls back to MB-received mode.
async function probeRemoteDirSize(input: {
  spec: SshConnectionConfig;
  remoteDir: string;
}): Promise<number | null> {
  try {
    const result = await runSshScript(
      input.spec,
      `du -sk ${shellQuote(input.remoteDir)} 2>/dev/null | cut -f1`,
      { timeoutMs: 15_000, maxBuffer: 16 * 1024 },
    );
    const kilobytes = Number.parseInt(result.stdout.trim(), 10);
    return Number.isFinite(kilobytes) && kilobytes > 0 ? kilobytes * 1024 : null;
  } catch {
    return null;
  }
}

export interface TransferProgress {
  // Backpressure-respecting counter to splice into a transport pipe.
  counter: Transform;
  // Last cumulative byte count observed by the counter.
  transferred: () => number;
  // Emit the terminal completion line. Idempotent.
  finish: () => Promise<void>;
  // Emit a terminal failure marker instead of a completion line. Idempotent.
  fail: () => Promise<void>;
}

// Wraps a throttled progress reporter behind a counting Transform so transports
// can `source.pipe(progress.counter).pipe(dest)`. When `totalBytes` is a known
// exact size (e.g. a git bundle) the reporter emits an exact percentage. When it
// is an estimate (tar upload / remote probe) we clamp the reported bytes to 99%
// of the estimate so an inaccurate total never shows a premature 100%; `finish`
// then emits the terminal 100% (or, in MB-only mode, the final MB) line.
//
// `totalBytes` may be a promise so an expensive size estimate (a local dir walk
// or a remote `du` probe) runs concurrently with the transfer instead of
// blocking the pipe from opening. Until it resolves the counter reports bytes in
// MB-only mode, then adopts the percentage once the total is known; `finish`
// awaits the estimate so the terminal 100% line is still guaranteed.
function createTransferProgress(input: {
  onProgress: RuntimeProgressSink;
  phase: RuntimeProgressPhase;
  direction: RuntimeProgressDirection;
  label?: string;
  totalBytes: number | null | Promise<number | null>;
  estimated: boolean;
}): TransferProgress {
  const reporter = createRuntimeProgressReporter({
    sink: input.onProgress,
    phase: input.phase,
    direction: input.direction,
    label: input.label,
    target: "ssh",
  });

  let total: number | null = null;
  let cap: number | null = null;
  const applyTotal = (value: number | null) => {
    total = value != null && value > 0 ? value : null;
    cap = total != null && input.estimated ? Math.floor(total * 0.99) : null;
  };
  const totalReady: Promise<void> =
    input.totalBytes != null && typeof (input.totalBytes as Promise<number | null>).then === "function"
      ? (input.totalBytes as Promise<number | null>).then(applyTotal, () => applyTotal(null))
      : (applyTotal(input.totalBytes as number | null), Promise.resolve());

  let transferred = 0;
  let chain: Promise<void> = Promise.resolve();
  const enqueue = (work: () => Promise<void>) => {
    chain = chain.then(work).catch(() => undefined);
  };

  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      transferred += chunk.length;
      const reported = cap != null ? Math.min(transferred, cap) : transferred;
      const totalSnapshot = total;
      enqueue(() => reporter.report(reported, totalSnapshot));
      callback(null, chunk);
    },
  });

  return {
    counter,
    transferred: () => transferred,
    finish: async () => {
      await chain.catch(() => undefined);
      await totalReady.catch(() => undefined);
      await reporter.complete(total != null ? total : transferred, total).catch(() => undefined);
    },
    fail: async () => {
      await chain.catch(() => undefined);
      await reporter.fail(transferred, total).catch(() => undefined);
    },
  };
}

// ServerAliveInterval only catches a dead connection. A transfer can also stop
// moving bytes while ssh stays up (a stuck remote reader, a tunnel that still
// answers keepalives), and nothing above the transport bounds it: the run waits
// forever before its agent process exists. Fail a transfer once no byte has
// moved for this long while it is streaming.
export const SSH_TRANSFER_STALL_TIMEOUT_MS = 5 * 60 * 1000;

function formatStallTimeout(ms: number): string {
  if (ms >= 60_000 && ms % 60_000 === 0) return `${ms / 60_000} min`;
  if (ms >= 1000) return `${Math.round(ms / 1000)} s`;
  return `${ms} ms`;
}

// Calls `onStall` once `stream` has emitted no data for `timeoutMs`. Attach it
// after the stream is piped: a `data` listener on an unpiped stream starts it
// flowing. Returns `stop`, which is idempotent.
function watchTransferStall(input: {
  stream: Readable | null | undefined;
  timeoutMs: number;
  /** Start the clock at the first byte, for a remote that prepares its data first. */
  startOnFirstByte?: boolean;
  onStall: (error: Error) => void;
}): () => void {
  const stream = input.stream;
  if (!stream || !(input.timeoutMs > 0)) return () => undefined;
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  const stop = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
    stream.off("data", arm);
  };
  function arm() {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      stop();
      input.onStall(new Error(`SSH transfer stalled: no data moved for ${formatStallTimeout(input.timeoutMs)}`));
    }, input.timeoutMs);
    timer.unref?.();
  }
  stream.on("data", arm);
  if (!input.startOnFirstByte) arm();
  return stop;
}

async function runSshScript(
  config: SshConnectionConfig,
  script: string,
  options: {
    timeoutMs?: number;
    maxBuffer?: number;
  } = {},
): Promise<SshCommandResult> {
  return await runSshCommand(
    config,
    script,
    options,
  );
}

async function clearLocalDirectory(
  localDir: string,
  preserveEntries: string[] = [],
): Promise<void> {
  await fs.mkdir(localDir, { recursive: true });
  const preserve = new Set(preserveEntries);
  const entries = await fs.readdir(localDir);
  await Promise.all(
    entries
      .filter((entry) => !preserve.has(entry))
      .map((entry) => fs.rm(path.join(localDir, entry), { recursive: true, force: true })),
  );
}

async function copyDirectoryContents(sourceDir: string, targetDir: string): Promise<void> {
  await fs.mkdir(targetDir, { recursive: true });
  const entries = await fs.readdir(sourceDir);
  await Promise.all(entries.map(async (entry) => {
    await fs.cp(path.join(sourceDir, entry), path.join(targetDir, entry), {
      recursive: true,
      force: true,
      preserveTimestamps: true,
      // Keep relative links as written. By default fs.cp rewrites them to
      // absolute paths into sourceDir, a staging directory the caller deletes.
      verbatimSymlinks: true,
    });
  }));
}

async function readLocalGitWorkspaceSnapshot(localDir: string): Promise<LocalGitWorkspaceSnapshot | null> {
  try {
    const insideWorkTree = await runLocalGit(localDir, ["rev-parse", "--is-inside-work-tree"], {
      timeout: 10_000,
      maxBuffer: 16 * 1024,
    });
    if (insideWorkTree.stdout.trim() !== "true") {
      return null;
    }

    const [headCommitResult, branchResult, deletedResult] = await Promise.all([
      runLocalGit(localDir, ["rev-parse", "HEAD"], {
        timeout: 10_000,
        maxBuffer: 16 * 1024,
      }),
      runLocalGit(localDir, ["rev-parse", "--abbrev-ref", "HEAD"], {
        timeout: 10_000,
        maxBuffer: 16 * 1024,
      }),
      runLocalGit(localDir, ["ls-files", "--deleted", "-z"], {
        timeout: 10_000,
        maxBuffer: 256 * 1024,
      }),
    ]);

    const branchName = branchResult.stdout.trim();
    return {
      headCommit: headCommitResult.stdout.trim(),
      branchName: branchName && branchName !== "HEAD" ? branchName : null,
      deletedPaths: deletedResult.stdout
        .split("\0")
        .map((entry) => entry.trim())
        .filter(Boolean),
    };
  } catch {
    return null;
  }
}

export async function streamLocalFileToSsh(input: {
  spec: SshConnectionConfig;
  localFile: string;
  remoteScript: string;
  progress?: TransferProgress;
  registerTransferProcess?: SshTransferProcessRegistrar;
  stallTimeoutMs?: number;
}): Promise<void> {
  const auth = await createSshAuthArgs(input.spec);
  const sshArgs = [
    ...auth.args,
    "-p",
    String(input.spec.port),
    `${input.spec.username}@${input.spec.host}`,
    `sh -c ${shellQuote(input.remoteScript)}`,
  ];

  let unregister: () => void = () => undefined;
  let stopStallWatch: () => void = () => undefined;
  await new Promise<void>((resolve, reject) => {
    const source = createReadStream(input.localFile);
    const ssh = spawn("ssh", sshArgs, {
      stdio: ["pipe", "ignore", "pipe"],
    });
    unregister = input.registerTransferProcess?.(ssh) ?? unregister;

    let sshStderr = "";
    let settled = false;
    let pipeError: Error | null = null;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      source.destroy();
      ssh.kill("SIGTERM");
      reject(error);
    };

    // When ssh dies mid-transfer, writing into its stdin fails with EPIPE.
    // Stop feeding it and let the close handler report ssh's own error.
    const onPipeError = (error: Error) => {
      pipeError ??= error;
      source.destroy();
    };

    ssh.stderr?.on("data", (chunk) => {
      sshStderr += String(chunk);
    });
    ssh.stdin?.on("error", onPipeError);
    source.on("error", fail);
    ssh.on("error", fail);
    if (input.progress) {
      input.progress.counter.on("error", fail);
      source.pipe(input.progress.counter).pipe(ssh.stdin ?? null);
    } else {
      source.pipe(ssh.stdin ?? null);
    }
    // Only the upload itself is timed. Once the file is handed over, the remote
    // script fetches and checks out the history, which moves no bytes.
    stopStallWatch = watchTransferStall({
      stream: source,
      timeoutMs: input.stallTimeoutMs ?? SSH_TRANSFER_STALL_TIMEOUT_MS,
      onStall: fail,
    });
    ssh.stdin?.on("finish", stopStallWatch);
    ssh.on("close", (code, signal) => {
      // A paused source behind a dead ssh would otherwise keep its file open.
      source.destroy();
      if (settled) return;
      settled = true;
      if ((code ?? 0) !== 0 || signal) {
        reject(new Error(sshStderr.trim() || `ssh exited with ${signal ? `signal ${signal}` : `code ${code ?? -1}`}`));
        return;
      }
      if (pipeError) {
        reject(pipeError);
        return;
      }
      resolve();
    });
  }).finally(async () => {
    stopStallWatch();
    unregister();
    await auth.cleanup();
  });
}

export async function streamSshToLocalFile(input: {
  spec: SshConnectionConfig;
  remoteScript: string;
  localFile: string;
  progress?: TransferProgress;
  stallTimeoutMs?: number;
}): Promise<void> {
  const auth = await createSshAuthArgs(input.spec);
  const sshArgs = [
    ...auth.args,
    "-p",
    String(input.spec.port),
    `${input.spec.username}@${input.spec.host}`,
    `sh -c ${shellQuote(input.remoteScript)}`,
  ];

  let stopStallWatch: () => void = () => undefined;
  await new Promise<void>((resolve, reject) => {
    const ssh = spawn("ssh", sshArgs, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const sink = createWriteStream(input.localFile, { mode: 0o600 });

    let sshStderr = "";
    let settled = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      ssh.kill("SIGTERM");
      sink.destroy();
      reject(error);
    };

    if (input.progress) {
      input.progress.counter.on("error", fail);
      ssh.stdout?.pipe(input.progress.counter).pipe(sink);
    } else {
      ssh.stdout?.pipe(sink);
    }
    // The remote writes the whole bundle before sending its first byte, so the
    // clock starts once the download does.
    stopStallWatch = watchTransferStall({
      stream: ssh.stdout,
      timeoutMs: input.stallTimeoutMs ?? SSH_TRANSFER_STALL_TIMEOUT_MS,
      startOnFirstByte: true,
      onStall: fail,
    });
    ssh.stdout?.on("end", stopStallWatch);
    ssh.stderr?.on("data", (chunk) => {
      sshStderr += String(chunk);
    });
    ssh.stdout?.on("error", fail);
    ssh.on("error", fail);
    sink.on("error", fail);
    // Settle only when ssh has exited AND the pipe has written every byte. ssh
    // can close while the progress counter still holds chunks; ending the sink
    // at that point cut the file short and still reported success, so git
    // later failed on the bundle with "early EOF". The pipe ends the sink once
    // the stream it drains has ended.
    let exitCode: number | null | undefined;
    let sinkFinished = false;
    const settleWhenWritten = () => {
      if (settled || exitCode === undefined || !sinkFinished) return;
      settled = true;
      resolve();
    };
    sink.on("finish", () => {
      sinkFinished = true;
      settleWhenWritten();
    });
    ssh.on("close", (code) => {
      exitCode = code;
      if ((code ?? 0) !== 0) {
        fail(new Error(sshStderr.trim() || `ssh exited with code ${code ?? -1}`));
        return;
      }
      settleWhenWritten();
    });
  }).finally(async () => {
    stopStallWatch();
    await auth.cleanup();
  });
}

async function importGitWorkspaceToSsh(input: {
  spec: SshRemoteExecutionSpec;
  localDir: string;
  remoteDir: string;
  snapshot: LocalGitWorkspaceSnapshot;
  onProgress?: RuntimeProgressSink;
  registerTransferProcess?: SshTransferProcessRegistrar;
}): Promise<void> {
  const bundleDir = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-ssh-bundle-"));
  const bundlePath = path.join(bundleDir, "workspace.bundle");
  // Per-import unique ref so concurrent imports against the same local repo
  // can't race on `update-ref` between this run's update and bundle create.
  const tempRef = `refs/paperclip/ssh-sync/import/${randomUUID()}`;

  try {
    await runLocalGit(input.localDir, ["update-ref", tempRef, input.snapshot.headCommit], {
      timeout: 10_000,
      maxBuffer: 16 * 1024,
    });
    await runLocalGit(input.localDir, ["bundle", "create", bundlePath, tempRef], {
      timeout: 60_000,
      maxBuffer: 1024 * 1024,
    });
    const originUrl = await readSanitizedOriginRemoteUrl(input.localDir);

    const remoteSetupScript = [
      "set -e",
      `mkdir -p ${shellQuote(path.posix.join(input.remoteDir, ".paperclip-runtime"))}`,
      `tmp_bundle=$(mktemp ${shellQuote(path.posix.join(input.remoteDir, ".paperclip-runtime", "import-XXXXXX.bundle"))})`,
      'trap \'rm -f "$tmp_bundle"\' EXIT',
      'cat > "$tmp_bundle"',
      `if [ ! -d ${shellQuote(path.posix.join(input.remoteDir, ".git"))} ]; then git init ${shellQuote(input.remoteDir)} >/dev/null; fi`,
      // Carry the workspace's (credential-scrubbed) origin into the transported
      // repo so branches there keep a publishable remote instead of reading as
      // remote-less snapshots. set-url covers a reused workspace whose origin
      // changed; add covers the fresh-init case. Best-effort under `set -e`.
      ...(originUrl
        ? [
          `{ git -C ${shellQuote(input.remoteDir)} remote set-url origin ${shellQuote(originUrl)} >/dev/null 2>&1 || git -C ${shellQuote(input.remoteDir)} remote add origin ${shellQuote(originUrl)} >/dev/null 2>&1; } || true`,
        ]
        : []),
      `git -C ${shellQuote(input.remoteDir)} fetch --force "$tmp_bundle" '${tempRef}:${tempRef}' >/dev/null`,
      input.snapshot.branchName
        ? `git -C ${shellQuote(input.remoteDir)} checkout --force -B ${shellQuote(input.snapshot.branchName)} ${shellQuote(input.snapshot.headCommit)} >/dev/null`
        : `git -C ${shellQuote(input.remoteDir)} -c advice.detachedHead=false checkout --force --detach ${shellQuote(input.snapshot.headCommit)} >/dev/null`,
      `git -C ${shellQuote(input.remoteDir)} reset --hard ${shellQuote(input.snapshot.headCommit)} >/dev/null`,
      `git -C ${shellQuote(input.remoteDir)} clean -fdx -e .paperclip-runtime >/dev/null`,
      // Drop the per-import ref on the remote side too so it can't accumulate.
      `git -C ${shellQuote(input.remoteDir)} update-ref -d ${shellQuote(tempRef)} >/dev/null 2>&1 || true`,
    ].join("\n");

    // The git bundle is a real local file of known size, so report an exact
    // percentage. No `workspace` label: the "Importing git history" phase is
    // already self-describing in the log line.
    const progress = input.onProgress
      ? createTransferProgress({
        onProgress: input.onProgress,
        phase: "Importing git history",
        direction: "to",
        totalBytes: (await fs.stat(bundlePath)).size,
        estimated: false,
      })
      : null;

    try {
      await streamLocalFileToSsh({
        spec: input.spec,
        localFile: bundlePath,
        remoteScript: remoteSetupScript,
        progress: progress ?? undefined,
        registerTransferProcess: input.registerTransferProcess,
      });
      await progress?.finish();
    } catch (error) {
      await progress?.fail();
      throw error;
    }
  } finally {
    await runLocalGit(input.localDir, ["update-ref", "-d", tempRef], {
      timeout: 10_000,
      maxBuffer: 16 * 1024,
    }).catch(() => undefined);
    await fs.rm(bundleDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function exportGitWorkspaceFromSsh(input: {
  spec: SshRemoteExecutionSpec;
  remoteDir: string;
  localDir: string;
  importedRef?: string;
  resetLocalWorkspace?: boolean;
  onProgress?: RuntimeProgressSink;
}): Promise<string> {
  const bundleDir = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-ssh-bundle-"));
  const bundlePath = path.join(bundleDir, "workspace.bundle");
  const importedRef = input.importedRef ?? `refs/paperclip/ssh-sync/imported/${randomUUID()}`;

  try {
    const exportScript = [
      "set -e",
      `git -C ${shellQuote(input.remoteDir)} update-ref refs/paperclip/ssh-sync/export HEAD`,
      `mkdir -p ${shellQuote(path.posix.join(input.remoteDir, ".paperclip-runtime"))}`,
      `tmp_bundle=$(mktemp ${shellQuote(path.posix.join(input.remoteDir, ".paperclip-runtime", "export-XXXXXX.bundle"))})`,
      'cleanup() { rm -f "$tmp_bundle"; git -C ' + shellQuote(input.remoteDir) + ' update-ref -d refs/paperclip/ssh-sync/export >/dev/null 2>&1 || true; }',
      'trap cleanup EXIT',
      `git -C ${shellQuote(input.remoteDir)} bundle create "$tmp_bundle" refs/paperclip/ssh-sync/export >/dev/null`,
      'cat "$tmp_bundle"',
    ].join("\n");

    // The remote bundle size isn't known before streaming, so report bytes
    // received (MB mode) with a terminal completion line.
    const progress = input.onProgress
      ? createTransferProgress({
        onProgress: input.onProgress,
        phase: "Exporting git history",
        direction: "from",
        totalBytes: null,
        estimated: false,
      })
      : null;

    try {
      await streamSshToLocalFile({
        spec: input.spec,
        remoteScript: exportScript,
        localFile: bundlePath,
        progress: progress ?? undefined,
      });
      await progress?.finish();
    } catch (error) {
      await progress?.fail();
      throw error;
    }

    await runLocalGit(input.localDir, ["fetch", "--force", bundlePath, `refs/paperclip/ssh-sync/export:${importedRef}`], {
      timeout: 60_000,
      maxBuffer: 1024 * 1024,
    });
    if (input.resetLocalWorkspace !== false) {
      await runLocalGit(input.localDir, ["reset", "--hard", importedRef], {
        timeout: 60_000,
        maxBuffer: 1024 * 1024,
      });
    }
    const importedHead = await runLocalGit(input.localDir, ["rev-parse", importedRef], {
      timeout: 10_000,
      maxBuffer: 16 * 1024,
    });
    return importedHead.stdout.trim();
  } finally {
    if (input.resetLocalWorkspace !== false) {
      await runLocalGit(input.localDir, ["update-ref", "-d", importedRef], {
        timeout: 10_000,
        maxBuffer: 16 * 1024,
      }).catch(() => undefined);
    }
    await fs.rm(bundleDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function integrateImportedGitHead(input: {
  localDir: string;
  importedHead: string;
}): Promise<void> {
  const isConcurrentRefUpdateError = (error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    return message.includes("cannot lock ref") && message.includes("expected");
  };

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const snapshot = await readLocalGitWorkspaceSnapshot(input.localDir);
    if (!snapshot) return;

    const currentHead = snapshot.headCommit;
    if (!currentHead || currentHead === input.importedHead) return;

    const headRef = snapshot.branchName ? `refs/heads/${snapshot.branchName}` : "HEAD";
    // `git merge-base` exits 1 when the commits share no ancestor — the only
    // outcome that authorizes the graft fallback below. Every other failure
    // (timeout, missing object, repository error) must keep failing the
    // integration instead of silently rewriting the tip.
    let noCommonAncestor = false;
    const mergeBase = await runLocalGit(input.localDir, ["merge-base", currentHead, input.importedHead], {
      timeout: 10_000,
      maxBuffer: 16 * 1024,
    }).catch((error: unknown) => {
      noCommonAncestor = (error as { code?: unknown } | null)?.code === 1;
      return null;
    });
    const mergeBaseHead = mergeBase?.stdout.trim() ?? "";

    if (mergeBaseHead === input.importedHead) {
      return;
    }

    if (mergeBaseHead === currentHead) {
      try {
        await runLocalGit(input.localDir, ["update-ref", headRef, input.importedHead, currentHead], {
          timeout: 10_000,
          maxBuffer: 16 * 1024,
        });
        return;
      } catch (error) {
        if (isConcurrentRefUpdateError(error) && attempt < 4) continue;
        throw error;
      }
    }

    if (noCommonAncestor) {
      // No common ancestor — merging is impossible and failing here would
      // discard the imported work. Graft it onto the current head instead;
      // see createUnrelatedHistoryGraftCommit.
      const graftCommit = await createUnrelatedHistoryGraftCommit({
        localDir: input.localDir,
        currentHead,
        importedHead: input.importedHead,
        syncLabel: "Paperclip SSH sync",
      });
      try {
        await runLocalGit(input.localDir, ["update-ref", headRef, graftCommit, currentHead], {
          timeout: 10_000,
          maxBuffer: 16 * 1024,
        });
        return;
      } catch (error) {
        if (isConcurrentRefUpdateError(error) && attempt < 4) continue;
        throw error;
      }
    }

    let mergedTree;
    try {
      mergedTree = await runLocalGit(input.localDir, ["merge-tree", "--write-tree", currentHead, input.importedHead], {
        timeout: 60_000,
        maxBuffer: 256 * 1024,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Failed to merge concurrent SSH git histories for ${currentHead.slice(0, 12)} and ${input.importedHead.slice(0, 12)}: ${reason}`,
      );
    }
    const mergedTreeId = mergedTree.stdout.trim().split("\n")[0]?.trim() ?? "";
    if (!mergedTreeId) {
      throw new Error("Failed to compute a merged git tree for SSH workspace restore.");
    }

    const mergeCommit = await runLocalGit(
      input.localDir,
      [
        ...GIT_SYNC_COMMIT_IDENTITY_ARGS,
        "commit-tree",
        mergedTreeId,
        "-p",
        currentHead,
        "-p",
        input.importedHead,
        "-m",
        `Paperclip SSH sync merge ${input.importedHead.slice(0, 12)}`,
      ],
      {
        timeout: 60_000,
        maxBuffer: 64 * 1024,
      },
    );
    try {
      await runLocalGit(input.localDir, ["update-ref", headRef, mergeCommit.stdout.trim(), currentHead], {
        timeout: 10_000,
        maxBuffer: 16 * 1024,
      });
      return;
    } catch (error) {
      if (isConcurrentRefUpdateError(error) && attempt < 4) continue;
      throw error;
    }
  }

  throw new Error(`Failed to integrate concurrent SSH git history for ${input.importedHead.slice(0, 12)} after multiple retries.`);
}

async function clearRemoteDirectory(input: {
  spec: SshConnectionConfig;
  remoteDir: string;
  preserveEntries?: string[];
}): Promise<void> {
  const preservePatterns = (input.preserveEntries ?? [])
    .map((entry) => `! -name ${shellQuote(entry)}`)
    .join(" ");
  const script = [
    "set -e",
    `mkdir -p ${shellQuote(input.remoteDir)}`,
    `find ${shellQuote(input.remoteDir)} -mindepth 1 -maxdepth 1 ${preservePatterns} -exec rm -rf -- {} +`,
  ].join("\n");
  await runSshScript(input.spec, script, {
    timeoutMs: 30_000,
    maxBuffer: 256 * 1024,
  });
}

async function removeDeletedPathsOnSsh(input: {
  spec: SshConnectionConfig;
  remoteDir: string;
  deletedPaths: string[];
}): Promise<void> {
  if (input.deletedPaths.length === 0) return;
  const quotedPaths = input.deletedPaths.map((entry) => shellQuote(entry)).join(" ");
  const script = `cd ${shellQuote(input.remoteDir)} && rm -rf -- ${quotedPaths}`;
  await runSshScript(input.spec, script, {
    timeoutMs: 30_000,
    maxBuffer: 256 * 1024,
  });
}

const PROJECT_REPOSITORY_NAME_PATTERN = /^[a-zA-Z0-9_-]+$/;

async function isLocalGitRepositoryRoot(localDir: string): Promise<boolean> {
  try {
    const toplevel = await runLocalGit(localDir, ["rev-parse", "--show-toplevel"], {
      timeout: 10_000,
      maxBuffer: 16 * 1024,
    });
    const [directory, repository] = await Promise.all([
      fs.realpath(localDir),
      fs.realpath(toplevel.stdout.trim()),
    ]);
    return directory === repository;
  } catch {
    return false;
  }
}

export async function listLocalProjectRepositories(localDir: string): Promise<string[]> {
  const root = path.join(localDir, PROJECT_REPOSITORIES_DIR);
  const rootStat = await fs.lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!rootStat) return [];
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error("Invalid project repositories directory");
  }
  const repositories: string[] = [];
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !PROJECT_REPOSITORY_NAME_PATTERN.test(entry.name)) {
      throw new Error("Invalid project repository directory");
    }
    const relative = `${PROJECT_REPOSITORIES_DIR}/${entry.name}`;
    if (!(await isLocalGitRepositoryRoot(path.join(localDir, relative)))) {
      throw new Error(`Project repository is not a Git checkout: ${relative}`);
    }
    repositories.push(relative);
  }
  return repositories.sort();
}

async function transportGitWorkspaceToSsh(input: {
  spec: SshRemoteExecutionSpec;
  localDir: string;
  remoteDir: string;
  snapshot: LocalGitWorkspaceSnapshot;
  exclude?: string[];
  /** Exact relative paths (git-ignored paths) to leave out of the upload. */
  excludeLiterals?: readonly string[];
  onProgress?: RuntimeProgressSink;
  progressLabel: string;
  registerTransferProcess?: SshTransferProcessRegistrar;
}): Promise<void> {
  await importGitWorkspaceToSsh({
    spec: input.spec,
    localDir: input.localDir,
    remoteDir: input.remoteDir,
    snapshot: input.snapshot,
    onProgress: input.onProgress,
    registerTransferProcess: input.registerTransferProcess,
  });
  await syncDirectoryToSsh({
    spec: input.spec,
    localDir: input.localDir,
    remoteDir: input.remoteDir,
    exclude: [".git", ".paperclip-runtime", ...(input.exclude ?? [])],
    excludeLiterals: input.excludeLiterals,
    onProgress: input.onProgress,
    progressLabel: input.progressLabel,
    registerTransferProcess: input.registerTransferProcess,
  });
  await removeDeletedPathsOnSsh({
    spec: input.spec,
    remoteDir: input.remoteDir,
    deletedPaths: input.snapshot.deletedPaths,
  });
}

async function excludeProjectRepositoriesOnSsh(spec: SshConnectionConfig, remoteDir: string): Promise<void> {
  const pattern = `/${PROJECT_REPOSITORIES_DIR}/`;
  const excludeFile = path.posix.join(remoteDir, ".git", "info", "exclude");
  await runSshScript(
    spec,
    `mkdir -p ${shellQuote(path.posix.dirname(excludeFile))} && ` +
      `{ grep -qxF ${shellQuote(pattern)} ${shellQuote(excludeFile)} 2>/dev/null || ` +
      `printf '\\n%s\\n' ${shellQuote(pattern)} >> ${shellQuote(excludeFile)}; }`,
    { timeoutMs: 30_000 },
  );
}

async function allocateLoopbackPort(host: string): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, host, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => reject(new Error("Failed to allocate a loopback port.")));
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(port);
      });
    });
  });
}

async function waitForCondition(
  fn: () => Promise<void>,
  options: {
    timeoutMs?: number;
    intervalMs?: number;
  } = {},
): Promise<void> {
  const timeoutAt = Date.now() + (options.timeoutMs ?? 10_000);
  const intervalMs = options.intervalMs ?? 200;
  let lastError: unknown = null;
  while (Date.now() < timeoutAt) {
    try {
      await fn();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("Timed out waiting for SSH fixture readiness.");
}

async function isPidRunning(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readProcessCommand(pid: number): Promise<string | null> {
  for (const format of ["command=", "args="]) {
    try {
      const result = await execFileText("ps", ["-o", format, "-p", String(pid)], {
        timeout: 5_000,
        maxBuffer: 16 * 1024,
      });
      const command = result.stdout.trim();
      if (command.length > 0) {
        return command;
      }
    } catch {
      continue;
    }
  }

  return null;
}

async function isSshEnvLabFixtureProcess(state: Pick<SshEnvLabFixtureState, "pid" | "sshdConfigPath">): Promise<boolean> {
  if (!(await isPidRunning(state.pid))) {
    return false;
  }

  const command = await readProcessCommand(state.pid);
  if (!command) {
    return false;
  }

  return command.includes(state.sshdConfigPath);
}

export async function getSshEnvLabSupport(): Promise<SshEnvLabSupport> {
  if (process.platform === "darwin" && process.env.PAPERCLIP_ENABLE_DARWIN_SSH_ENV_LAB !== "1") {
    return {
      supported: false,
      reason: "SSH env-lab fixture is disabled on macOS; set PAPERCLIP_ENABLE_DARWIN_SSH_ENV_LAB=1 to opt in.",
    };
  }

  for (const command of ["ssh", "sshd", "ssh-keygen"]) {
    if (!(await commandExists(command))) {
      return {
        supported: false,
        reason: `Missing required command: ${command}`,
      };
    }
  }

  return {
    supported: true,
    reason: null,
  };
}

export function buildKnownHostsEntry(input: {
  host: string;
  port: number;
  publicKey: string;
}): string {
  return `[${input.host}]:${input.port} ${input.publicKey.trim()}`;
}

const SSH_LOGIN_PROFILE_STEPS = [
  'if [ -f /etc/profile ]; then . /etc/profile >/dev/null 2>&1 || true; fi',
  'if [ -f "$HOME/.profile" ]; then . "$HOME/.profile" >/dev/null 2>&1 || true; fi',
  'if [ -f "$HOME/.bash_profile" ]; then . "$HOME/.bash_profile" >/dev/null 2>&1 || true; elif [ -f "$HOME/.bashrc" ]; then . "$HOME/.bashrc" >/dev/null 2>&1 || true; fi',
  'if [ -f "$HOME/.zprofile" ]; then . "$HOME/.zprofile" >/dev/null 2>&1 || true; fi',
] as const;

// sshd does not stop a command that has no PTY when the connection drops, so an
// agent keeps running with no owner: it holds memory and can keep changing things
// while the run is already failed and a retry is starting. The run guard is a
// small watcher started beside the agent command. It stops the command's process
// tree once the sshd session behind it is gone and the command is still running.
//
// A run ends with its connection, so this takes nothing a reconnect could use, and
// a normal exit stops the guard without touching anything the run left behind.
// Three misses in a row keep one failed `ps` under load from stopping a healthy
// run. The guard fails open: with neither sshd nor a hidden process in its ancestry
// (or no usable `ps`) it never starts, and a failed check ends it without stopping
// anything.
//
// It watches the parent of the topmost process it can see, not the session itself.
// A host that mounts /proc with hidepid hides sshd's session process from the user
// it runs as, because that process is not dumpable. So the first ancestor `ps`
// cannot see counts as the session, and the session is gone once that topmost
// process has another parent.
//
// It only matches this command: the descendants of its root process plus its own
// process group, which sshd creates per command. Another run under the same user
// has another group. The group is left out unless the topmost process leads it, so
// it can never be sshd's own group. It uses `grep` rather than `case` because bash
// 3.2, which is /bin/sh on macOS, misparses a `case` pattern inside `$(...)`.
const SSH_RUN_GUARD_SCRIPT = [
  "root=$1; session=$2; top=$3; group=$4; self=$$",
  "run_pids() { ps -A -o pid=,ppid=,pgid= 2>/dev/null | awk -v root=\"$root\" -v group=\"$group\" -v self=\"$self\" '"
    + "{ pid[NR] = $1; parent[NR] = $2; if (group > 1 && $3 == group) mark[$1] = 1 } "
    + "END { mark[root] = 1; "
    + "do { grew = 0; for (i = 1; i <= NR; i++) if (!(pid[i] in mark) && (parent[i] in mark)) { mark[pid[i]] = 1; grew = 1 } } while (grew); "
    + "for (i = 1; i <= NR; i++) if ((pid[i] in mark) && pid[i] != self && parent[i] != self && pid[i] > 1) print pid[i] }'; }",
  "misses=0",
  "while [ \"$misses\" -lt 3 ]; do",
  "  sleep 5",
  "  ps -o pid= -p \"$root\" >/dev/null 2>&1 || exit 0",
  "  if [ \"$(ps -o ppid= -p \"$top\" 2>/dev/null | tr -d \" \")\" = \"$session\" ]; then misses=0; else misses=$((misses + 1)); fi",
  "done",
  "if command -v logger >/dev/null 2>&1; then logger -t paperclip-run-guard \"SSH connection lost; stopping process tree of $root\"; fi",
  "pids=$(run_pids)",
  "kill -TERM $pids 2>/dev/null",
  "i=0",
  "while [ \"$i\" -lt 10 ]; do",
  "  sleep 1",
  "  left=",
  "  for pid in $pids; do if ps -o pid= -p \"$pid\" >/dev/null 2>&1; then left=\"$left $pid\"; fi; done",
  "  if [ -z \"$left\" ]; then exit 0; fi",
  "  i=$((i + 1))",
  "done",
  "more=$(run_pids)",
  "kill -KILL $left $more 2>/dev/null",
].join("\n");

// Runs in the login shell before the profiles and env values load, so no value
// reaches the watcher's environment. `$$` stays the agent's pid, because the script
// ends in `exec`. The watcher's stdio is /dev/null, so it never holds the ssh channel
// open, and the extra fork takes it out of the agent's process tree.
export const SSH_RUN_GUARD_STEP = [
  "pc_top=$$; pc_session=$PPID; pc_i=0",
  "while [ \"$pc_i\" -lt 8 ] && [ \"${pc_session:-0}\" -gt 1 ]; do"
    + " pc_comm=$(ps -o comm= -p \"$pc_session\" 2>/dev/null);"
    + " if [ -z \"$pc_comm\" ] || echo \"$pc_comm\" | grep -q sshd; then break; fi;"
    + " pc_top=$pc_session; pc_session=$(ps -o ppid= -p \"$pc_session\" 2>/dev/null | tr -d \" \"); pc_i=$((pc_i + 1)); done",
  "if [ \"$pc_i\" -lt 8 ] && [ \"${pc_session:-0}\" -gt 1 ]; then"
    + " pc_group=$(ps -o pgid= -p \"$$\" 2>/dev/null | tr -d \" \");"
    + " if [ \"$pc_group\" != \"$pc_top\" ]; then pc_group=0; fi;"
    + ` ( sh -c ${shellQuote(SSH_RUN_GUARD_SCRIPT)} paperclip-run-guard "$$" "$pc_session" "$pc_top" "\${pc_group:-0}" </dev/null >/dev/null 2>&1 & );`
    + " fi",
  "true",
].join("; ");

// A killed, timed-out or dropped SSH client says nothing about the command it
// started: that command has no PTY, so it runs on until it ends by itself or the
// run guard stops it. The caller then has no proof that the run's process is
// gone, and without that proof nothing may read or remove what the process still
// writes (its agent files). The stop record closes that gap: the command leaves
// its process id on the host when it starts, and after an unclean client exit
// `confirmSshRunStopped` asks the host whether that process has ended.
//
// Only this process counts, as for a clean exit, where the client returns once
// the command itself has ended. A process the command left behind is not waited
// for in either case.
const SSH_RUN_STOP_RECORD_DIR = "run-stop";
// A record is read within about a minute of the client's exit. Records of runs
// that ended cleanly are never read; a later start removes them at this age.
const SSH_RUN_STOP_RECORD_RETENTION_DAYS = 2;
const SSH_RUN_STOP_MARKER = "PAPERCLIP_RUN_STOP=";
/** How long the host is given to end a run's process after the client is gone. */
export const SSH_RUN_STOP_DEFAULT_WAIT_SECONDS = 45;
const SSH_RUN_STOP_MAX_WAIT_SECONDS = 600;

/** `stopped`: the recorded process has ended. `running`: it outlived the wait. `unknown`: no usable record or no answer. */
export type SshRunStopState = "stopped" | "running" | "unknown";

/**
 * Where a run's command records its process id on the host, or null when the
 * run id cannot name a file. One record per run: a later start of the same run
 * replaces it, and only the latest start can still be running.
 */
export function sshRunStopRecordPath(
  config: Pick<SshConnectionConfig, "remoteWorkspacePath">,
  runId: string,
): string | null {
  const base = typeof config.remoteWorkspacePath === "string" ? config.remoteWorkspacePath.trim() : "";
  if (!base || !/^[A-Za-z0-9_-]{1,128}$/.test(runId)) return null;
  return path.posix.join(base, ".paperclip-runtime", SSH_RUN_STOP_RECORD_DIR, runId);
}

/**
 * The script step that writes the record. It runs in the shell that later
 * becomes the command (the script ends in `exec`), so `$$` is the command's own
 * process id, also inside the subshell. A host that cannot write the record
 * still starts the command: the caller then gets no proof, as before. `>`
 * empties an earlier record of the same run first, so a write that fails
 * leaves an unusable record, never the process id of an earlier start. Only
 * the record directory and its files are private; the runtime directory above
 * it keeps the mode its other users gave it.
 */
export function buildSshRunStopRecordStep(recordPath: string): string {
  const dir = path.posix.dirname(recordPath);
  return `{ ( mkdir -p ${shellQuote(path.posix.dirname(dir))} && umask 077 &&`
    + ` mkdir -p ${shellQuote(dir)} && printf '%s\\n' "$$" > ${shellQuote(recordPath)};`
    + ` find ${shellQuote(dir)} -type f -mtime +${SSH_RUN_STOP_RECORD_RETENTION_DAYS} -exec rm -f {} + ) >/dev/null 2>&1 || true; }`;
}

/**
 * The host-side check. It never signals anything: it waits until the recorded
 * process is gone, at most `waitSeconds`, and says what it saw. A record that
 * is missing, empty or not a plain process id proves nothing. `kill -0` fails
 * for a process of another user too, which is right here: the run's own process
 * cannot have become one.
 */
export function buildSshRunStopCheckScript(recordPath: string, waitSeconds: number): string {
  const wait = Math.max(0, Math.min(SSH_RUN_STOP_MAX_WAIT_SECONDS, Math.floor(waitSeconds)));
  return [
    `f=${shellQuote(recordPath)}`,
    `if [ ! -f "$f" ]; then echo ${SSH_RUN_STOP_MARKER}unknown; exit 0; fi`,
    'pid=$(head -n 1 "$f" 2>/dev/null | tr -d " \\t\\r")',
    `case "$pid" in ""|*[!0-9]*|0*|??????????*) echo ${SSH_RUN_STOP_MARKER}unknown; exit 0 ;; esac`,
    `if [ "$pid" -le 1 ]; then echo ${SSH_RUN_STOP_MARKER}unknown; exit 0; fi`,
    "i=0",
    'while kill -0 "$pid" 2>/dev/null; do',
    `  if [ "$i" -ge ${wait} ]; then echo ${SSH_RUN_STOP_MARKER}running; exit 0; fi`,
    "  sleep 1",
    "  i=$((i + 1))",
    "done",
    'rm -f "$f"',
    `echo ${SSH_RUN_STOP_MARKER}stopped`,
  ].join("\n");
}

/** The check's answer, or `unknown` when its output holds none. */
export function parseSshRunStopState(stdout: string): SshRunStopState {
  const lines = stdout.split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = (lines[index] ?? "").trim();
    if (!line.startsWith(SSH_RUN_STOP_MARKER)) continue;
    const state = line.slice(SSH_RUN_STOP_MARKER.length);
    return state === "stopped" || state === "running" ? state : "unknown";
  }
  return "unknown";
}

/**
 * Asks the host whether the process that `recordPath` names has ended, waiting
 * up to `waitSeconds` for it. One short SSH call without the login profiles; it
 * is made only after a client exit that proves nothing by itself. Every failure
 * (host unreachable, timeout, odd output) is `unknown`, never `stopped`.
 */
export async function confirmSshRunStopped(
  config: SshConnectionConfig,
  input: { recordPath: string; waitSeconds?: number },
): Promise<SshRunStopState> {
  const waitSeconds = Math.max(0, Math.min(SSH_RUN_STOP_MAX_WAIT_SECONDS, Math.floor(input.waitSeconds ?? SSH_RUN_STOP_DEFAULT_WAIT_SECONDS)));
  let cleanup: () => Promise<void> = () => Promise.resolve();
  try {
    const auth = await createSshAuthArgs(config);
    cleanup = auth.cleanup;
    const result = await execFileText(
      "ssh",
      [...auth.args, ...sshDestinationArgs(config, buildSshRunStopCheckScript(input.recordPath, waitSeconds))],
      // The connect timeout is 10 s; the rest is the host's own wait.
      { timeout: (waitSeconds + 20) * 1000, maxBuffer: 64 * 1024 },
    );
    return parseSshRunStopState(result.stdout);
  } catch {
    return "unknown";
  } finally {
    await cleanup().catch(() => undefined);
  }
}

const SSH_STAGED_ENV_MARKER = "PAPERCLIP_STAGED_ENV_DIR=";
// mktemp output under the remote TMPDIR. The path is pasted into the remote
// script, so quotes, `$`, backquotes and backslashes are refused.
const SSH_STAGED_ENV_DIR_PATTERN = /^\/[^'"`$\\\r\n\0]*\/paperclip-env\.[A-Za-z0-9]+$/;
const SSH_ENV_STAGING_TIMEOUT_MS = 30_000;
const SSH_STAGED_ENV_DISCARD_TIMEOUT_MS = 10_000;

/**
 * The remote script of the staging call. It reads `KEY='value'` lines from
 * stdin into a private file and prints the directory that holds it. It runs
 * without the login profiles, so no profile can read the secrets on stdin.
 */
export const SSH_ENV_STAGING_SCRIPT = [
  "umask 077",
  'd=$(mktemp -d "${TMPDIR:-/tmp}/paperclip-env.XXXXXXXX") || exit 1',
  `if cat > "$d/env"; then printf '${SSH_STAGED_ENV_MARKER}%s\\n' "$d"; else rm -rf "$d"; exit 1; fi`,
].join("; ");

/** The staging call's stdin: one `KEY='value'` line per secret. */
export function buildSshStagedEnvFile(entries: ReadonlyArray<readonly [string, string]>): string {
  return entries.map(([key, value]) => `${key}=${shellQuote(value)}\n`).join("");
}

/** The staged directory a staging call printed, or null when its output holds none. */
export function parseSshStagedEnvDir(stdout: string): string | null {
  const lines = stdout.split(/\r?\n/);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index] ?? "";
    if (!line.startsWith(SSH_STAGED_ENV_MARKER)) continue;
    const dir = line.slice(SSH_STAGED_ENV_MARKER.length);
    return SSH_STAGED_ENV_DIR_PATTERN.test(dir) ? dir : null;
  }
  return null;
}

// A glob for `case`: letters, digits, underscores, `*` and bracket classes of
// letters, digits and underscores. Nothing in it can quote, expand or end the
// pattern, so it is pasted into the remote script as is.
const SSH_ENV_NAME_GLOB_PATTERN = /^(?:[A-Za-z0-9_*]|\[[A-Za-z0-9_]+\])+$/;

function isValidSshEnvNameGlob(value: string): boolean {
  return SSH_ENV_NAME_GLOB_PATTERN.test(value) && value.replace(/\*/g, "").length > 0;
}

/**
 * The script steps that run after the login profiles: unset the listed keys
 * and every exported name that matches an unset glob, export the staged
 * secrets, then delete the staged file. The secrets therefore win over values
 * a profile exports. With nothing staged or unset there are no steps, so the
 * script stays byte-identical to one without staging.
 */
export function buildSshEnvLoadSteps(input: {
  stagedDir: string | null;
  unsetEnvKeys: readonly string[];
  unsetEnvPatterns?: readonly string[];
}): string[] {
  const steps: string[] = [];
  if (input.unsetEnvKeys.length > 0) steps.push(`unset ${input.unsetEnvKeys.join(" ")}`);
  const patterns = input.unsetEnvPatterns ?? [];
  if (patterns.length > 0) {
    for (const pattern of patterns) {
      if (!isValidSshEnvNameGlob(pattern)) throw new Error(`Invalid SSH environment name pattern: ${pattern}`);
    }
    // `env` lists the exported names; BRE `sed` keeps the name of each
    // `NAME=value` line, in the same form on GNU, BSD and BusyBox. A line from
    // inside a multi-line value only adds one more candidate, and only names
    // that match a glob are unset.
    steps.push(
      `for k in $(env | sed -n 's/^\\([A-Za-z_][A-Za-z0-9_]*\\)=.*/\\1/p'); do ` +
        `case "$k" in ${patterns.join("|")}) unset "$k" ;; esac; done`,
    );
  }
  if (input.stagedDir) {
    steps.push(
      "set -a",
      `. ${shellQuote(`${input.stagedDir}/env`)}`,
      "set +a",
      `rm -rf ${shellQuote(input.stagedDir)}`,
    );
  }
  return steps;
}

/** Removes the staged file when the script stops before it gets there. */
function stagedEnvExitTrap(stagedDir: string | null): string {
  return stagedDir ? `trap "rm -rf '${stagedDir}'" EXIT; ` : "";
}

/** Thrown when the call that stages secret env values fails. */
export class SshEnvStagingError extends Error {
  readonly code: number | null;
  readonly signal: string | null;
  readonly killed: boolean;
  readonly stdout: string;
  readonly stderr: string;

  constructor(message: string, detail: {
    code?: number | null;
    signal?: string | null;
    killed?: boolean;
    stdout?: string;
    stderr?: string;
  } = {}) {
    super(message);
    this.name = "SshEnvStagingError";
    this.code = detail.code ?? null;
    this.signal = detail.signal ?? null;
    this.killed = detail.killed ?? false;
    this.stdout = detail.stdout ?? "";
    this.stderr = detail.stderr ?? "";
  }
}

interface SshRemoteEnvPlan {
  /** Values under a known non-secret name (`SSH_INLINE_ENV_KEYS`), which may ride the command line. */
  inline: Array<[string, string]>;
  /** Every other value, staged through a file. */
  staged: Array<[string, string]>;
  unset: string[];
  unsetPatterns: string[];
}

function planSshRemoteEnv(
  entries: Array<[string, string]>,
  options: SshRemoteEnvOptions,
): SshRemoteEnvPlan {
  const secretKeys = new Set(options.secretEnvKeys ?? []);
  const plan: SshRemoteEnvPlan = { inline: [], staged: [], unset: [], unsetPatterns: [] };
  for (const entry of entries) {
    if (!isSshInlineEnvKey(entry[0]) || secretKeys.has(entry[0])) plan.staged.push(entry);
    else plan.inline.push(entry);
  }
  for (const key of options.unsetEnvKeys ?? []) {
    if (!isValidShellEnvKey(key)) {
      throw new Error(`Invalid SSH environment variable key: ${key}`);
    }
    if (!plan.unset.includes(key)) plan.unset.push(key);
  }
  // Checked here, before anything is staged on the host.
  for (const pattern of options.unsetEnvPatterns ?? []) {
    if (!isValidSshEnvNameGlob(pattern)) {
      throw new Error(`Invalid SSH environment name pattern: ${pattern}`);
    }
    if (!plan.unsetPatterns.includes(pattern)) plan.unsetPatterns.push(pattern);
  }
  return plan;
}

function sshDestinationArgs(config: SshConnectionConfig, remoteScript: string): string[] {
  return [
    "-p",
    String(config.port),
    `${config.username}@${config.host}`,
    `sh -c ${shellQuote(remoteScript)}`,
  ];
}

async function stageSshSecretEnv(
  config: SshConnectionConfig,
  authArgs: string[],
  entries: Array<[string, string]>,
): Promise<string> {
  let result: SshCommandResult;
  try {
    result = await spawnText("ssh", [...authArgs, ...sshDestinationArgs(config, SSH_ENV_STAGING_SCRIPT)], {
      stdin: buildSshStagedEnvFile(entries),
      timeout: SSH_ENV_STAGING_TIMEOUT_MS,
      maxBuffer: 64 * 1024,
    });
  } catch (error) {
    const failure = error as { code?: unknown; signal?: unknown; killed?: unknown; stdout?: unknown; stderr?: unknown };
    const stderr = typeof failure.stderr === "string" ? failure.stderr : "";
    throw new SshEnvStagingError(
      stderr.trim() || "Could not stage the run's secret environment on the SSH host.",
      {
        code: typeof failure.code === "number" ? failure.code : null,
        signal: typeof failure.signal === "string" ? failure.signal : null,
        killed: failure.killed === true,
        stdout: typeof failure.stdout === "string" ? failure.stdout : "",
        stderr,
      },
    );
  }
  const stagedDir = parseSshStagedEnvDir(result.stdout);
  if (!stagedDir) {
    throw new SshEnvStagingError("The SSH host did not report where it staged the run's secret environment.", {
      stdout: result.stdout,
      stderr: result.stderr,
    });
  }
  return stagedDir;
}

/** Best effort: removes a staged env file that the remote command never consumed. */
async function discardStagedSshEnv(config: SshConnectionConfig, stagedDir: string): Promise<void> {
  let cleanup: () => Promise<void> = () => Promise.resolve();
  try {
    const auth = await createSshAuthArgs(config);
    cleanup = auth.cleanup;
    await execFileText("ssh", [...auth.args, ...sshDestinationArgs(config, `rm -rf ${shellQuote(stagedDir)}`)], {
      timeout: SSH_STAGED_ENV_DISCARD_TIMEOUT_MS,
      maxBuffer: 16 * 1024,
    });
  } catch {
    // The file stays private to the SSH user (0600 in a 0700 directory). A
    // failed removal must not hide the original failure.
  } finally {
    await cleanup().catch(() => undefined);
  }
}

/** True when ssh itself failed (exit 255, killed, or not started), so the remote script may never have run. */
function sshTransportMayHaveSkippedScript(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code !== "number" || code === 255;
}

export async function runSshCommand(
  config: SshConnectionConfig,
  remoteCommand: string,
  options: {
    env?: Record<string, string>;
    stdin?: string;
    timeoutMs?: number;
    maxBuffer?: number;
  } & SshRemoteEnvOptions = {},
): Promise<SshCommandResult> {
  let cleanup: () => Promise<void> = () => Promise.resolve();
  try {
    const auth = await createSshAuthArgs(config);
    cleanup = auth.cleanup;
    const sshArgs = [...auth.args];
    const envEntries = Object.entries(options.env ?? {})
      .filter((entry): entry is [string, string] => typeof entry[1] === "string");
    for (const [key] of envEntries) {
      if (!isValidShellEnvKey(key)) {
        throw new Error(`Invalid SSH environment variable key: ${key}`);
      }
    }
    const envPlan = planSshRemoteEnv(envEntries, options);
    const stagedDir = envPlan.staged.length > 0
      ? await stageSshSecretEnv(config, auth.args, envPlan.staged)
      : null;

    // Mirror buildSshSpawnTarget: source the login profiles first, then run
    // `env KEY=VAL cmd` so user-supplied identity overrides win over anything a
    // profile re-exports. The SSH target is an operator-configured host, not a
    // Paperclip sandbox image, so it can expose `node` or an agent CLI only
    // through a login profile; a non-login SSH command would miss that PATH.
    // Source `/etc/profile` first so a host that exposes the PATH through
    // `/etc/profile.d` scripts still resolves node and the agent CLI.
    // The script no longer sources `nvm.sh`; a profile that adds nvm still runs.
    // .bash_profile typically sources .bashrc itself; only source .bashrc
    // directly when no .bash_profile exists, so a host that adds nvm in
    // .bashrc still resolves node without a double-run of the setup.
    // Only known non-secret values ride the ssh argv (SSH_INLINE_ENV_KEYS):
    // every other value arrives through the staged file, loaded after the
    // profiles (buildSshEnvLoadSteps).
    const envArgs = envPlan.inline.map(([key, value]) => `${key}=${shellQuote(value)}`);
    const remoteScript = stagedEnvExitTrap(stagedDir) + [
      ...SSH_LOGIN_PROFILE_STEPS,
      ...buildSshEnvLoadSteps({ stagedDir, unsetEnvKeys: envPlan.unset, unsetEnvPatterns: envPlan.unsetPatterns }),
      envArgs.length > 0
        ? `exec env ${envArgs.join(" ")} sh -c ${shellQuote(remoteCommand)}`
        : `exec sh -c ${shellQuote(remoteCommand)}`,
    ].join(" && ");

    sshArgs.push(...sshDestinationArgs(config, remoteScript));

    try {
      return options.stdin != null
        ? await spawnText("ssh", sshArgs, {
            stdin: options.stdin,
            timeout: options.timeoutMs ?? 15_000,
            maxBuffer: options.maxBuffer ?? 1024 * 128,
          })
        : await execFileText("ssh", sshArgs, {
            timeout: options.timeoutMs ?? 15_000,
            maxBuffer: options.maxBuffer ?? 1024 * 128,
          });
    } catch (error) {
      if (stagedDir && sshTransportMayHaveSkippedScript(error)) {
        await discardStagedSshEnv(config, stagedDir);
      }
      throw error;
    }
  } finally {
    await cleanup();
  }
}

export async function buildSshSpawnTarget(input: {
  spec: SshRemoteExecutionSpec;
  command: string;
  args: string[];
  env: Record<string, string>;
  /**
   * Where the command records its process id before it starts (see
   * `sshRunStopRecordPath`). Set by a caller that must later prove the
   * command has ended even when its SSH client was killed or dropped.
   */
  stopRecordPath?: string | null;
} & SshRemoteEnvOptions): Promise<{
  command: string;
  args: string[];
  cleanup: () => Promise<void>;
  /**
   * Present when env values were staged on the host. Best effort: removes
   * the staged file. Call it when the ssh process failed to start, exited
   * with 255, or was killed or timed out, because the remote script may never
   * have consumed the file. Calling it after the script removed the file is
   * harmless.
   */
  discardStagedEnv?: () => Promise<void>;
}> {
  for (const key of Object.keys(input.env)) {
    if (!isValidShellEnvKey(key)) {
      throw new Error(`Invalid SSH environment variable key: ${key}`);
    }
  }
  const envPlan = planSshRemoteEnv(
    Object.entries(input.env).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    input,
  );
  const auth = await createSshAuthArgs(input.spec);
  let stagedDir: string | null = null;
  try {
    stagedDir = envPlan.staged.length > 0
      ? await stageSshSecretEnv(input.spec, auth.args, envPlan.staged)
      : null;
  } catch (error) {
    await auth.cleanup();
    throw error;
  }
  const sshArgs = [...auth.args];
  const envArgs = envPlan.inline.map(([key, value]) => `${key}=${shellQuote(value)}`);
  const remoteCommandParts = [shellQuote(input.command), ...input.args.map((arg) => shellQuote(arg))].join(" ");
  // Source the login profiles first, then run `env KEY=VAL cmd` so
  // user-supplied identity overrides win over anything a profile re-exports.
  // The SSH target is an operator-configured host, not a Paperclip sandbox
  // image, so it can expose `node` or an agent CLI only through a login
  // profile; a non-login SSH command would miss that PATH. Source
  // `/etc/profile` first so a host that exposes the PATH through
  // `/etc/profile.d` scripts still resolves node and the agent CLI. The script
  // no longer sources `nvm.sh`; a profile that adds nvm still runs.
  // .bash_profile typically sources .bashrc itself; only source .bashrc
  // directly when no .bash_profile exists, so a host that adds nvm in
  // .bashrc still resolves node without a double-run of the setup.
  // Only known non-secret values ride the ssh argv, which every local user
  // can list (SSH_INLINE_ENV_KEYS): every other value arrives through the
  // staged file, loaded after the profiles.
  const remoteScript = stagedEnvExitTrap(stagedDir) + [
    SSH_RUN_GUARD_STEP,
    ...(input.stopRecordPath ? [buildSshRunStopRecordStep(input.stopRecordPath)] : []),
    ...SSH_LOGIN_PROFILE_STEPS,
    ...buildSshEnvLoadSteps({ stagedDir, unsetEnvKeys: envPlan.unset, unsetEnvPatterns: envPlan.unsetPatterns }),
    `cd ${shellQuote(input.spec.remoteCwd)}`,
    envArgs.length > 0
      ? `exec env ${envArgs.join(" ")} ${remoteCommandParts}`
      : `exec ${remoteCommandParts}`,
  ].join(" && ");

  sshArgs.push(...sshDestinationArgs(input.spec, remoteScript));

  const staged = stagedDir;
  return {
    command: "ssh",
    args: sshArgs,
    cleanup: auth.cleanup,
    ...(staged ? { discardStagedEnv: () => discardStagedSshEnv(input.spec, staged) } : {}),
  };
}

export async function syncDirectoryToSsh(input: {
  spec: SshRemoteExecutionSpec;
  localDir: string;
  remoteDir: string;
  exclude?: string[];
  /** Exact relative paths to leave out (for example git-ignored paths). */
  excludeLiterals?: readonly string[];
  followSymlinks?: boolean;
  onProgress?: RuntimeProgressSink;
  progressLabel?: string;
  registerTransferProcess?: SshTransferProcessRegistrar;
  stallTimeoutMs?: number;
}): Promise<void> {
  const auth = await createSshAuthArgs(input.spec);
  const sshArgs = [
    ...auth.args,
    "-p",
    String(input.spec.port),
    `${input.spec.username}@${input.spec.host}`,
    `sh -c ${shellQuote(`mkdir -p ${shellQuote(input.remoteDir)} && tar -xf - -C ${shellQuote(input.remoteDir)}`)}`,
  ];
  const excludeFile = input.excludeLiterals && input.excludeLiterals.length > 0
    ? await withTempFile("paperclip-ssh-tar-exclude-", tarExcludeFileContents(input.excludeLiterals), 0o600)
    : null;

  // tar's archive size isn't known until tar finishes, so estimate it from the
  // local file sizes and clamp the reported percent to 99% until the pipe closes.
  // The estimate walk runs concurrently with the transfer so it never delays the
  // pipe from opening on large workspaces.
  const progress = input.onProgress
    ? createTransferProgress({
      onProgress: input.onProgress,
      phase: "Syncing",
      direction: "to",
      label: input.progressLabel,
      totalBytes: estimateLocalDirSize({
        localDir: input.localDir,
        exclude: input.exclude,
        excludeLiterals: input.excludeLiterals,
        followSymlinks: input.followSymlinks,
      }),
      estimated: true,
    })
    : null;

  let unregister: () => void = () => undefined;
  let stopStallWatch: () => void = () => undefined;
  try {
    await new Promise<void>((resolve, reject) => {
    const tarArgs = [
      ...(input.followSymlinks ? ["-h"] : []),
      "-C",
      input.localDir,
      ...tarExcludeArgs(input.exclude),
      ...(excludeFile ? ["-X", excludeFile.path] : []),
      "-cf",
      "-",
      ".",
    ];
    const tar = spawn("tar", tarArgs, {
      stdio: ["ignore", "pipe", "pipe"],
      env: tarSpawnEnv(),
    });
    const ssh = spawn("ssh", sshArgs, {
      stdio: ["pipe", "ignore", "pipe"],
    });
    unregister = input.registerTransferProcess?.(ssh) ?? unregister;

    let tarStderr = "";
    let sshStderr = "";
    let settled = false;
    let tarExited = false;
    let sshExited = false;
    let tarExitCode: number | null = null;
    let sshExitCode: number | null = null;
    let sshSignal: NodeJS.Signals | null = null;
    let pipeError: Error | null = null;

    const maybeFinish = () => {
      if (settled || !tarExited || !sshExited) {
        return;
      }
      settled = true;
      // ssh's own error explains a broken pipe better than the EPIPE it caused.
      if ((sshExitCode ?? 0) !== 0 || sshSignal) {
        reject(new Error(sshStderr.trim() || `ssh exited with ${sshSignal ? `signal ${sshSignal}` : `code ${sshExitCode ?? -1}`}`));
        return;
      }
      if (pipeError) {
        reject(pipeError);
        return;
      }
      if ((tarExitCode ?? 0) !== 0) {
        reject(new Error(tarStderr.trim() || `tar exited with code ${tarExitCode ?? -1}`));
        return;
      }
      resolve();
    };

    const fail = (error: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      tar.kill("SIGTERM");
      ssh.kill("SIGTERM");
      reject(error);
    };

    // When ssh dies mid-transfer (a dropped tunnel, a cancelled run), writing
    // into its stdin fails with EPIPE. An unheard stream error would crash the
    // whole host process, so record it, stop the producer, and let the close
    // handlers settle the transfer.
    const onPipeError = (error: Error) => {
      pipeError ??= error;
      tar.kill("SIGTERM");
    };
    ssh.stdin?.on("error", onPipeError);
    tar.stdout?.on("error", onPipeError);

    if (progress) {
      progress.counter.on("error", fail);
      tar.stdout?.pipe(progress.counter).pipe(ssh.stdin ?? null);
    } else {
      tar.stdout?.pipe(ssh.stdin ?? null);
    }
    // Only the upload is timed; after ssh's stdin ends the remote tar only
    // finishes writing what it already has.
    stopStallWatch = watchTransferStall({
      stream: tar.stdout,
      timeoutMs: input.stallTimeoutMs ?? SSH_TRANSFER_STALL_TIMEOUT_MS,
      onStall: fail,
    });
    ssh.stdin?.on("finish", stopStallWatch);
    tar.stderr?.on("data", (chunk) => {
      tarStderr += String(chunk);
    });
    ssh.stderr?.on("data", (chunk) => {
      sshStderr += String(chunk);
    });

    tar.on("error", fail);
    ssh.on("error", fail);
    tar.on("close", (code) => {
      tarExited = true;
      tarExitCode = code;
      maybeFinish();
    });
    ssh.on("close", (code, signal) => {
      sshExited = true;
      sshExitCode = code;
      sshSignal = signal;
      // Nothing reads tar's output any more; make sure it does not linger.
      // Killing tar is not enough: when ssh exits, Node destroys its stdin,
      // the progress counter is unpiped, and tar's stdout stays paused behind
      // it. tar exits, but its stdout never reads EOF, so tar never emits
      // `close` and the transfer never settles. Destroy that stdout.
      if (!tarExited) {
        tar.kill("SIGTERM");
        tar.stdout?.destroy();
      }
      maybeFinish();
    });
    }).finally(async () => {
      stopStallWatch();
      unregister();
      await auth.cleanup();
      await excludeFile?.cleanup();
    });
    await progress?.finish();
  } catch (error) {
    await progress?.fail();
    throw error;
  }
}

export async function syncDirectoryFromSsh(input: {
  spec: SshRemoteExecutionSpec;
  remoteDir: string;
  localDir: string;
  exclude?: string[];
  /** Exact relative paths to leave on the remote (for example git-ignored paths). */
  excludeLiterals?: readonly string[];
  preserveLocalEntries?: string[];
  onProgress?: RuntimeProgressSink;
  progressLabel?: string;
  stallTimeoutMs?: number;
}): Promise<void> {
  const auth = await createSshAuthArgs(input.spec);
  const stagingDir = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-ssh-sync-back-"));
  const tarExcludeWords = tarExcludeArgs(input.exclude).map(shellQuote);
  // Literal excludes can be numerous, so they reach the remote tar as an
  // exclude file streamed over stdin instead of on the command line.
  const excludeFileContents = input.excludeLiterals && input.excludeLiterals.length > 0
    ? `${tarExcludeFileContents(input.excludeLiterals)}\n`
    : null;
  const remoteTarScript = excludeFileContents
    ? [
      "set -e",
      'exclude_file=$(mktemp "${TMPDIR:-/tmp}/paperclip-tar-exclude.XXXXXX")',
      'trap \'rm -f "$exclude_file"\' EXIT',
      'cat > "$exclude_file"',
      `cd ${shellQuote(input.remoteDir)}`,
      `tar ${[...tarExcludeWords, "-X", '"$exclude_file"', "-cf", "-", "."].join(" ")}`,
    ].join("\n")
    : [
      `cd ${shellQuote(input.remoteDir)}`,
      `tar ${[...tarExcludeWords, "-cf", "-", "."].join(" ")}`,
    ].join(" && ");
  const sshArgs = [
    ...auth.args,
    "-p",
    String(input.spec.port),
    `${input.spec.username}@${input.spec.host}`,
    `sh -c ${shellQuote(remoteTarScript)}`,
  ];

  // The remote tar size isn't known locally, so probe the remote directory for
  // an estimate (clamped to 99%). The probe runs concurrently with the transfer
  // so its round-trip never delays the restore; when it is unavailable we report
  // bytes received in MB mode with a terminal completion line.
  const progress = input.onProgress
    ? createTransferProgress({
      onProgress: input.onProgress,
      phase: "Restoring",
      direction: "from",
      label: input.progressLabel,
      totalBytes: probeRemoteDirSize({ spec: input.spec, remoteDir: input.remoteDir }),
      estimated: true,
    })
    : null;

  let stopStallWatch: () => void = () => undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const ssh = spawn("ssh", sshArgs, {
        stdio: [excludeFileContents ? "pipe" : "ignore", "pipe", "pipe"],
      });
      const tar = spawn("tar", ["-xf", "-", "-C", stagingDir], {
        stdio: ["pipe", "ignore", "pipe"],
        env: tarSpawnEnv(),
      });

      let sshStderr = "";
      let tarStderr = "";
      let settled = false;
      let sshExited = false;
      let tarExited = false;
      let sshExitCode: number | null = null;
      let sshSignal: NodeJS.Signals | null = null;
      let tarExitCode: number | null = null;
      let pipeError: Error | null = null;

      const maybeFinish = () => {
        if (settled || !sshExited || !tarExited) return;
        settled = true;
        if ((sshExitCode ?? 0) !== 0 || sshSignal) {
          reject(new Error(sshStderr.trim() || `ssh exited with ${sshSignal ? `signal ${sshSignal}` : `code ${sshExitCode ?? -1}`}`));
          return;
        }
        if ((tarExitCode ?? 0) !== 0) {
          reject(new Error(tarStderr.trim() || `tar exited with code ${tarExitCode ?? -1}`));
          return;
        }
        if (pipeError) {
          reject(pipeError);
          return;
        }
        resolve();
      };

      // A local tar that dies turns the pipe into EPIPE; a remote that exits
      // early does the same to the exclude-file write. Record it and stop the
      // producer instead of letting an unheard stream error crash the host.
      const onPipeError = (error: Error) => {
        pipeError ??= error;
        ssh.kill("SIGTERM");
      };
      tar.stdin?.on("error", onPipeError);
      ssh.stdout?.on("error", onPipeError);
      if (excludeFileContents && ssh.stdin) {
        ssh.stdin.on("error", onPipeError);
        ssh.stdin.end(excludeFileContents);
      }

      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        ssh.kill("SIGTERM");
        tar.kill("SIGTERM");
        reject(error);
      };

      if (progress) {
        progress.counter.on("error", fail);
        ssh.stdout?.pipe(progress.counter).pipe(tar.stdin ?? null);
      } else {
        ssh.stdout?.pipe(tar.stdin ?? null);
      }
      stopStallWatch = watchTransferStall({
        stream: ssh.stdout,
        timeoutMs: input.stallTimeoutMs ?? SSH_TRANSFER_STALL_TIMEOUT_MS,
        onStall: fail,
      });
      ssh.stdout?.on("end", stopStallWatch);
      ssh.stderr?.on("data", (chunk) => {
        sshStderr += String(chunk);
      });
      tar.stderr?.on("data", (chunk) => {
        tarStderr += String(chunk);
      });

      ssh.on("error", fail);
      tar.on("error", fail);
      ssh.on("close", (code, signal) => {
        sshExited = true;
        sshExitCode = code;
        sshSignal = signal;
        maybeFinish();
      });
      tar.on("close", (code) => {
        tarExited = true;
        tarExitCode = code;
        if (!sshExited && (code ?? 0) !== 0) {
          ssh.kill("SIGTERM");
          // The mirror of the upload case: with the consumer gone, ssh's
          // stdout stays paused behind the progress counter and ssh never
          // emits `close`.
          ssh.stdout?.destroy();
        }
        maybeFinish();
      });
    });
    await progress?.finish();

    await clearLocalDirectory(input.localDir, input.preserveLocalEntries);
    await copyDirectoryContents(stagingDir, input.localDir);
  } catch (error) {
    await progress?.fail();
    throw error;
  } finally {
    stopStallWatch();
    await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    await auth.cleanup();
  }
}

// The workspace's git-ignored paths (build output, dependency trees, local
// secrets): the anchor's relative to `localDir`, and each managed project
// repository's (`.paperclip-repositories/*`) relative to that repository, which
// travels as its own git checkout. They never travel to or from an SSH host:
// the remote rebuilds them, and pulling remote build output back is what grew
// a 160 MB workspace to 2 GB per run. The anchor list leaves the project
// repositories out even though `.git/info/exclude` ignores their directory.
// An unreadable snapshot falls back to sending everything, as before. The
// snapshot keeps its path lists in a temporary manifest; `--directory`
// collapses ignored trees, so the lists themselves stay small, and the
// manifest is disposed before returning.
async function readWorkspaceIgnoredPaths(
  localDir: string,
): Promise<{ anchor: string[]; repositories: Map<string, string[]> }> {
  let snapshot: GitWorkspaceSnapshot | null = null;
  try {
    snapshot = await readGitWorkspaceSnapshot(localDir);
    if (!snapshot) return { anchor: [], repositories: new Map() };
    const projectRepositories = snapshot.repositories ?? [];
    const repositories = new Map(
      projectRepositories.map((repository) => [repository.path, [...workspacePaths(repository.snapshot.ignoredPaths)]]),
    );
    const anchor = [...workspacePaths(snapshot.ignoredPaths)].filter((relative) =>
      !projectRepositories.some((repository) =>
        relative === repository.path || relative.startsWith(`${repository.path}/`)));
    return { anchor, repositories };
  } catch {
    return { anchor: [], repositories: new Map() };
  } finally {
    await disposeGitWorkspaceSnapshot(snapshot).catch(() => undefined);
  }
}

// The remote workspace's own git-ignored paths, so build output an agent
// created on the host stays there. A path the baseline still covers is kept
// in the transfer: dropping it would read as a remote deletion.
async function readRemoteIgnoredPathsOutsideBaseline(input: {
  spec: SshConnectionConfig;
  remoteDir: string;
  baseline: DirectorySnapshot;
}): Promise<string[]> {
  let stdout = "";
  try {
    stdout = (await runSshScript(
      input.spec,
      `cd ${shellQuote(input.remoteDir)} && git ls-files -z --others --ignored --exclude-standard --directory 2>/dev/null || true`,
      { timeoutMs: 60_000, maxBuffer: 8 * 1024 * 1024 },
    )).stdout;
  } catch {
    return [];
  }
  const covered = new Set<string>();
  for (const [relative] of input.baseline.entries) {
    covered.add(relative);
    let slash = relative.lastIndexOf("/");
    while (slash > 0) {
      const parent = relative.slice(0, slash);
      if (covered.has(parent)) break;
      covered.add(parent);
      slash = parent.lastIndexOf("/");
    }
  }
  return stdout
    .split("\0")
    .map((entry) => entry.replace(/\/+$/, ""))
    .filter((entry) => entry.length > 0 && !covered.has(entry));
}

export async function prepareWorkspaceForSshExecution(input: {
  spec: SshRemoteExecutionSpec;
  localDir: string;
  remoteDir?: string;
  onProgress?: RuntimeProgressSink;
  workspaceFileMode?: "all";
  workspaceExclude?: string[];
  registerTransferProcess?: SshTransferProcessRegistrar;
}): Promise<{
  gitBacked: boolean;
  /** The anchor's git-ignored paths, left out of the upload and the pull-back. */
  ignoredPaths: string[];
  repositories?: string[];
  /** Each transported project repository's own git-ignored paths, relative to it. */
  repositoryIgnoredPaths?: Record<string, string[]>;
}> {
  const remoteDir = input.remoteDir ?? input.spec.remoteCwd;
  const gitSnapshot = input.workspaceFileMode === "all" ? null : await readLocalGitWorkspaceSnapshot(input.localDir);

  if (gitSnapshot) {
    const repositories = await listLocalProjectRepositories(input.localDir);
    const ignored = await readWorkspaceIgnoredPaths(input.localDir);
    const ignoredPaths = ignored.anchor;
    await transportGitWorkspaceToSsh({
      spec: input.spec,
      localDir: input.localDir,
      remoteDir,
      snapshot: gitSnapshot,
      exclude: repositories.length > 0 ? [PROJECT_REPOSITORIES_DIR] : [],
      excludeLiterals: ignoredPaths,
      onProgress: input.onProgress,
      progressLabel: "workspace",
      registerTransferProcess: input.registerTransferProcess,
    });
    if (repositories.length > 0) {
      await excludeProjectRepositoriesOnSsh(input.spec, remoteDir);
    }
    const repositoryIgnoredPaths: Record<string, string[]> = {};
    for (const relative of repositories) {
      const localDir = path.join(input.localDir, relative);
      const snapshot = await readLocalGitWorkspaceSnapshot(localDir);
      if (!snapshot) throw new Error(`Cannot read the Git state of project repository: ${relative}`);
      repositoryIgnoredPaths[relative] = ignored.repositories.get(relative) ?? [];
      await transportGitWorkspaceToSsh({
        spec: input.spec,
        localDir,
        remoteDir: path.posix.join(remoteDir, relative),
        snapshot,
        excludeLiterals: repositoryIgnoredPaths[relative],
        onProgress: input.onProgress,
        progressLabel: relative,
        registerTransferProcess: input.registerTransferProcess,
      });
    }
    return {
      gitBacked: true,
      ignoredPaths,
      ...(repositories.length > 0 ? { repositories, repositoryIgnoredPaths } : {}),
    };
  }

  await clearRemoteDirectory({
    spec: input.spec,
    remoteDir,
    preserveEntries: [".paperclip-runtime"],
  });
  await syncDirectoryToSsh({
    spec: input.spec,
    localDir: input.localDir,
    remoteDir,
    exclude: [".paperclip-runtime", ...(input.workspaceFileMode === "all" ? input.workspaceExclude ?? [] : [])],
    onProgress: input.onProgress,
    progressLabel: "workspace",
    registerTransferProcess: input.registerTransferProcess,
  });
  return { gitBacked: false, ignoredPaths: [] };
}

export async function restoreWorkspaceFromSshExecution(input: {
  spec: SshRemoteExecutionSpec;
  localDir: string;
  remoteDir?: string;
  baselineSnapshot?: DirectorySnapshot;
  /**
   * The literal git-ignored paths the upload left out. They are part of
   * `baselineSnapshot.exclude`, but reach the remote tar escaped, through an
   * exclude file, together with the remote's own ignored paths.
   */
  ignoredPaths?: readonly string[];
  restoreGitHistory?: boolean;
  onProgress?: RuntimeProgressSink;
  /** Project repositories restored separately, each with its own baseline and git-ignored paths. */
  repositories?: Array<{ path: string; baselineSnapshot?: DirectorySnapshot; ignoredPaths?: readonly string[] }>;
}): Promise<void> {
  const remoteDir = input.remoteDir ?? input.spec.remoteCwd;
  const repositories = input.repositories ?? [];
  for (const repository of repositories) {
    if (
      path.posix.dirname(repository.path) !== PROJECT_REPOSITORIES_DIR ||
      !PROJECT_REPOSITORY_NAME_PATTERN.test(path.posix.basename(repository.path))
    ) {
      throw new Error(`Invalid project repository path: ${repository.path}`);
    }
    if (input.baselineSnapshot && !repository.baselineSnapshot) {
      throw new Error(`Project repository has no workspace baseline: ${repository.path}`);
    }
  }
  if (
    input.baselineSnapshot &&
    repositories.length > 0 &&
    !input.baselineSnapshot.exclude.includes(PROJECT_REPOSITORIES_DIR)
  ) {
    throw new Error(`Workspace baseline must exclude ${PROJECT_REPOSITORIES_DIR} when project repositories are restored separately`);
  }
  for (const repository of repositories) {
    await restoreWorkspaceRootFromSsh({
      spec: input.spec,
      localDir: path.join(input.localDir, repository.path),
      remoteDir: path.posix.join(remoteDir, repository.path),
      baselineSnapshot: repository.baselineSnapshot,
      ignoredPaths: repository.ignoredPaths,
      restoreGitHistory: input.restoreGitHistory,
      onProgress: input.onProgress,
      progressLabel: repository.path,
    });
  }
  await restoreWorkspaceRootFromSsh({
    spec: input.spec,
    localDir: input.localDir,
    remoteDir,
    baselineSnapshot: input.baselineSnapshot,
    ignoredPaths: input.ignoredPaths,
    restoreGitHistory: input.restoreGitHistory,
    onProgress: input.onProgress,
    progressLabel: "workspace",
    hasProjectRepositories: repositories.length > 0,
  });
}

async function restoreWorkspaceRootFromSsh(input: {
  spec: SshRemoteExecutionSpec;
  localDir: string;
  remoteDir: string;
  baselineSnapshot?: DirectorySnapshot;
  /** The literal git-ignored paths the upload of this root left out. */
  ignoredPaths?: readonly string[];
  restoreGitHistory?: boolean;
  onProgress?: RuntimeProgressSink;
  progressLabel: string;
  hasProjectRepositories?: boolean;
}): Promise<void> {
  const remoteDir = input.remoteDir;
  if (input.baselineSnapshot) {
    const stagingDir = await fs.mkdtemp(path.join(os.tmpdir(), "paperclip-ssh-sync-back-"));
    const importedRef = input.restoreGitHistory
      ? `refs/paperclip/ssh-sync/imported/${randomUUID()}`
      : null;
    try {
      const importedHead = input.restoreGitHistory
        ? await exportGitWorkspaceFromSsh({
          spec: input.spec,
          remoteDir,
          localDir: input.localDir,
          importedRef: importedRef ?? undefined,
          resetLocalWorkspace: false,
          onProgress: input.onProgress,
        })
        : null;
      const localIgnored = new Set(input.ignoredPaths ?? []);
      const remoteIgnored = await readRemoteIgnoredPathsOutsideBaseline({
        spec: input.spec,
        remoteDir,
        baseline: input.baselineSnapshot,
      });
      await syncDirectoryFromSsh({
        spec: input.spec,
        remoteDir,
        localDir: stagingDir,
        exclude: input.baselineSnapshot.exclude.filter((entry) => !localIgnored.has(entry)),
        excludeLiterals: [...new Set([...localIgnored, ...remoteIgnored])],
        onProgress: input.onProgress,
        progressLabel: input.progressLabel,
      });
      await mergeDirectoryWithBaseline({
        baseline: input.baselineSnapshot,
        sourceDir: stagingDir,
        targetDir: input.localDir,
        // Git history advances via integrateImportedGitHead; the working tree
        // still comes from the remote file snapshot so dirty remote edits win.
        beforeApply: importedHead
          ? async () => {
            await integrateImportedGitHead({
              localDir: input.localDir,
              importedHead,
            });
          }
          : undefined,
      });
    } finally {
      if (importedRef) {
        await runLocalGit(input.localDir, ["update-ref", "-d", importedRef], {
          timeout: 10_000,
          maxBuffer: 16 * 1024,
        }).catch(() => undefined);
      }
      await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    }
    return;
  }
  const gitSnapshot = await readLocalGitWorkspaceSnapshot(input.localDir);

  if (gitSnapshot) {
    const projectRepositoryEntries = input.hasProjectRepositories ? [PROJECT_REPOSITORIES_DIR] : [];
    await exportGitWorkspaceFromSsh({
      spec: input.spec,
      remoteDir,
      localDir: input.localDir,
      onProgress: input.onProgress,
    });
    await syncDirectoryFromSsh({
      spec: input.spec,
      remoteDir,
      localDir: input.localDir,
      exclude: [".git", ".paperclip-runtime", ...projectRepositoryEntries],
      preserveLocalEntries: [".git", ...projectRepositoryEntries],
      onProgress: input.onProgress,
      progressLabel: input.progressLabel,
    });
    return;
  }

  await syncDirectoryFromSsh({
    spec: input.spec,
    remoteDir,
    localDir: input.localDir,
    exclude: [".paperclip-runtime"],
    onProgress: input.onProgress,
    progressLabel: input.progressLabel,
  });
}

export async function ensureSshWorkspaceReady(
  config: SshConnectionConfig,
): Promise<{ remoteCwd: string }> {
  const result = await runSshCommand(
    config,
    `mkdir -p ${shellQuote(config.remoteWorkspacePath)} && cd ${shellQuote(config.remoteWorkspacePath)} && pwd`,
  );
  return {
    remoteCwd: result.stdout.trim(),
  };
}

const SSH_ENV_LAB_FIXTURE_PATH_FIELDS = [
  "rootDir",
  "workspaceDir",
  "statePath",
  "clientPrivateKeyPath",
  "clientPublicKeyPath",
  "hostPrivateKeyPath",
  "hostPublicKeyPath",
  "authorizedKeysPath",
  "knownHostsPath",
  "sshdConfigPath",
  "sshdLogPath",
] as const satisfies readonly (keyof SshEnvLabFixtureState)[];

// True when candidate is an absolute path equal to rootDir or nested under
// it. Used to reject a state file whose paths point outside the fixture
// root it was read from.
function isPathRootedAt(candidate: string, rootDir: string): boolean {
  if (!path.isAbsolute(candidate)) return false;
  if (candidate === rootDir) return true;
  const relative = path.relative(rootDir, candidate);
  return (
    relative.length > 0 &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

// The state file is untrusted input: any local process running as the same
// user can write one. A forged pid or an empty sshdConfigPath would weaken
// isSshEnvLabFixtureProcess's identity check — an empty string is a
// substring of every command line, so it would match any running process.
// Reject a state file that fails this check before any identity check or
// signal runs against it.
function isValidSshEnvLabFixtureState(
  raw: SshEnvLabFixtureState,
  expectedRootDir: string,
): boolean {
  if (!Number.isSafeInteger(raw.pid) || raw.pid <= 0) return false;
  if (raw.rootDir !== expectedRootDir) return false;

  for (const field of SSH_ENV_LAB_FIXTURE_PATH_FIELDS) {
    const value = raw[field];
    if (typeof value !== "string" || !isPathRootedAt(value, expectedRootDir)) {
      return false;
    }
  }

  const expectedSshdConfigPath = path.join(expectedRootDir, "sshd_config");
  if (raw.sshdConfigPath.length === 0 || raw.sshdConfigPath !== expectedSshdConfigPath) {
    return false;
  }

  return true;
}

export async function readSshEnvLabFixtureState(
  statePath: string,
): Promise<SshEnvLabFixtureState | null> {
  try {
    // Resolve a relative statePath against the current working directory
    // before use. The state validator below only accepts absolute paths, and
    // a relative statePath must resolve to the same absolute directory every
    // time a caller reads it, no matter the process working directory.
    const resolvedStatePath = path.resolve(statePath);
    const raw = JSON.parse(await fs.readFile(resolvedStatePath, "utf8")) as SshEnvLabFixtureState;
    if (!raw || raw.kind !== "ssh_openbsd") return null;
    if (!isValidSshEnvLabFixtureState(raw, path.dirname(resolvedStatePath))) return null;
    return raw;
  } catch {
    return null;
  }
}

async function waitUntilFixtureProcessExits(
  state: Pick<SshEnvLabFixtureState, "pid" | "sshdConfigPath">,
  timeoutMs: number,
  intervalMs = 100,
): Promise<boolean> {
  const timeoutAt = Date.now() + timeoutMs;
  while (true) {
    if (!(await isSshEnvLabFixtureProcess(state))) return true;
    if (Date.now() >= timeoutAt) return false;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

// Sends a signal to a pid and treats an already-dead process as success.
// The identity check that runs before this call is not free: it spawns
// `ps`, which opens a real gap between the check and the signal. If the
// process exits inside that gap, `process.kill` throws ESRCH even though
// the outcome the caller wants (the process is gone) already holds. Any
// other error, such as EPERM for a pid that belongs to another user, must
// still propagate.
function signalFixtureProcess(pid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(pid, signal);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ESRCH") {
      return false;
    }
    throw error;
  }
}

// Bounded shutdown escalation shared by every caller that must stop a
// fixture process: send SIGTERM, wait, re-check process identity (the pid
// can be reused in the gap between two signals), then SIGKILL, then wait
// again. Returns true only when the listener is confirmed gone.
async function escalateSshEnvLabFixtureShutdown(
  state: Pick<SshEnvLabFixtureState, "pid" | "sshdConfigPath">,
): Promise<boolean> {
  if (!(await isSshEnvLabFixtureProcess(state))) return true;

  if (!signalFixtureProcess(state.pid, "SIGTERM")) return true;
  if (await waitUntilFixtureProcessExits(state, 5_000)) return true;

  if (!(await isSshEnvLabFixtureProcess(state))) return true;
  if (!signalFixtureProcess(state.pid, "SIGKILL")) return true;
  if (await waitUntilFixtureProcessExits(state, 2_000)) return true;

  return !(await isSshEnvLabFixtureProcess(state));
}

// Accepts a state path or an already-read state so a caller that already
// holds the fixture state in memory does not have to depend on the state
// file, which a teardown step may have already removed.
export async function stopSshEnvLabFixture(
  stateOrPath: string | SshEnvLabFixtureState,
): Promise<boolean> {
  const state = typeof stateOrPath === "string"
    ? await readSshEnvLabFixtureState(stateOrPath)
    : stateOrPath;
  if (!state) return false;

  if (!(await escalateSshEnvLabFixtureShutdown(state))) {
    throw new Error(
      `SSH env-lab fixture did not stop: pid ${state.pid} on port ${state.port} is still running after SIGKILL.`,
    );
  }

  // Remove the root directory only after the listener process is confirmed
  // gone. Removing it earlier would delete the state file the process needs
  // for a later stop attempt to find and signal it.
  await fs.rm(state.rootDir, { recursive: true, force: true }).catch(() => undefined);
  return true;
}

export async function startSshEnvLabFixture(input: {
  statePath: string;
  bindHost?: string;
  host?: string;
  // Test-only. Shortens the readiness wait below its 10 second default, so
  // a regression test can force the start-failure cleanup path without a
  // real 10 second wait.
  readinessTimeoutMs?: number;
}): Promise<SshEnvLabFixtureState> {
  // Resolve a relative statePath against the current working directory once,
  // up front. Every derived path (rootDir and the persisted statePath field)
  // must be absolute, so the state validator in readSshEnvLabFixtureState
  // accepts the file that this function writes.
  const statePath = path.resolve(input.statePath);
  const existing = await readSshEnvLabFixtureState(statePath);
  if (existing && await isSshEnvLabFixtureProcess(existing)) {
    return existing;
  }
  if (existing) {
    await fs.rm(existing.rootDir, { recursive: true, force: true }).catch(() => undefined);
  }

  const support = await getSshEnvLabSupport();
  if (!support.supported) {
    throw new Error(`SSH env-lab fixture is unavailable: ${support.reason}`);
  }
  const sshdPath = await resolveCommandPath("sshd");
  if (!sshdPath) {
    throw new Error("SSH env-lab fixture is unavailable: missing required command: sshd");
  }

  const bindHost = input.bindHost ?? "127.0.0.1";
  const host = input.host ?? bindHost;
  const rootDir = path.dirname(statePath);
  await fs.mkdir(rootDir, { recursive: true });

  const username = os.userInfo().username;
  const port = await allocateLoopbackPort(bindHost);
  const workspaceDir = path.join(rootDir, "workspace");
  const clientPrivateKeyPath = path.join(rootDir, "client_key");
  const clientPublicKeyPath = `${clientPrivateKeyPath}.pub`;
  const hostPrivateKeyPath = path.join(rootDir, "host_key");
  const hostPublicKeyPath = `${hostPrivateKeyPath}.pub`;
  const authorizedKeysPath = path.join(rootDir, "authorized_keys");
  const knownHostsPath = path.join(rootDir, "known_hosts");
  const sshdConfigPath = path.join(rootDir, "sshd_config");
  const sshdLogPath = path.join(rootDir, "sshd.log");
  const sshdPidPath = path.join(rootDir, "sshd.pid");

  await fs.mkdir(workspaceDir, { recursive: true });
  await execFileText("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", clientPrivateKeyPath], {
    timeout: 15_000,
  });
  await execFileText("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", hostPrivateKeyPath], {
    timeout: 15_000,
  });

  await fs.copyFile(clientPublicKeyPath, authorizedKeysPath);
  const hostPublicKey = (await execFileText("ssh-keygen", ["-y", "-f", hostPrivateKeyPath], {
    timeout: 15_000,
  })).stdout.trim();
  await fs.writeFile(
    knownHostsPath,
    `${buildKnownHostsEntry({ host, port, publicKey: hostPublicKey })}\n`,
    { mode: 0o600 },
  );
  await fs.writeFile(
    sshdConfigPath,
    [
      `Port ${port}`,
      `ListenAddress ${bindHost}`,
      `HostKey ${hostPrivateKeyPath}`,
      `PidFile ${sshdPidPath}`,
      `AuthorizedKeysFile ${authorizedKeysPath}`,
      "PasswordAuthentication no",
      "ChallengeResponseAuthentication no",
      "KbdInteractiveAuthentication no",
      "PubkeyAuthentication yes",
      "PermitRootLogin no",
      "UsePAM no",
      "StrictModes no",
      `AllowUsers ${username}`,
      "LogLevel VERBOSE",
      "PrintMotd no",
      "UseDNS no",
      "Subsystem sftp internal-sftp",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );

  const child = spawn(sshdPath, ["-D", "-f", sshdConfigPath, "-E", sshdLogPath], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  const state: SshEnvLabFixtureState = {
    kind: "ssh_openbsd",
    bindHost,
    host,
    port,
    username,
    rootDir,
    workspaceDir,
    statePath,
    pid: child.pid ?? 0,
    createdAt: new Date().toISOString(),
    clientPrivateKeyPath,
    clientPublicKeyPath,
    hostPrivateKeyPath,
    hostPublicKeyPath,
    authorizedKeysPath,
    knownHostsPath,
    sshdConfigPath,
    sshdLogPath,
  };

  if (!state.pid) {
    throw new Error("Failed to start SSH env-lab fixture.");
  }

  try {
    await waitForCondition(async () => {
      if (!(await isPidRunning(state.pid))) {
        const logOutput = await fs.readFile(sshdLogPath, "utf8").catch(() => "");
        throw new Error(logOutput || "SSH env-lab fixture exited before becoming ready.");
      }
      const config = await buildSshEnvLabFixtureConfig(state);
      await ensureSshWorkspaceReady(config);
    }, { timeoutMs: input.readinessTimeoutMs ?? 10_000, intervalMs: 250 });
    await fs.writeFile(statePath, JSON.stringify(state, null, 2), { mode: 0o600 });
    return state;
  } catch (error) {
    // No state file exists on this path yet, so a later stopSshEnvLabFixture
    // call can never find this pid. Escalate and wait for exit here, the
    // same way stopSshEnvLabFixture does, before the root directory goes
    // away — otherwise a slow-to-exit sshd survives as an orphan with its
    // root directory already gone.
    const stopped = await escalateSshEnvLabFixtureShutdown(state);
    if (stopped) {
      await fs.rm(rootDir, { recursive: true, force: true }).catch(() => undefined);
    } else {
      const survivalNote =
        `SSH env-lab fixture pid ${state.pid} on port ${state.port} is still running after SIGKILL. ` +
        `Kept ${rootDir} for inspection; no state file exists to target it with a later stop call.`;
      if (error instanceof Error) {
        error.message = `${error.message}\n${survivalNote}`;
      } else {
        console.error(survivalNote);
      }
    }
    throw error;
  }
}

export async function buildSshEnvLabFixtureConfig(
  state: SshEnvLabFixtureState,
): Promise<SshConnectionConfig> {
  const [privateKey, knownHosts] = await Promise.all([
    fs.readFile(state.clientPrivateKeyPath, "utf8"),
    fs.readFile(state.knownHostsPath, "utf8"),
  ]);
  return {
    host: state.host,
    port: state.port,
    username: state.username,
    remoteWorkspacePath: state.workspaceDir,
    privateKey,
    knownHosts,
    strictHostKeyChecking: true,
  };
}

export async function readSshEnvLabFixtureStatus(statePath: string): Promise<{
  running: boolean;
  state: SshEnvLabFixtureState | null;
}> {
  const state = await readSshEnvLabFixtureState(statePath);
  if (!state) {
    return { running: false, state: null };
  }
  return {
    running: await isSshEnvLabFixtureProcess(state),
    state,
  };
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}
