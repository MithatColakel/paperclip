import { createHash } from "node:crypto";
import path from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import { heartbeatRuns, type Db } from "@paperclipai/db";
import { adapterExecutionTargetEnablesSandboxDuplexBridge } from "@paperclipai/adapter-utils/execution-target";
import { parseObject } from "../../adapters/utils.js";
import { logger } from "../../middleware/logger.js";
import { AgentDirectoryReuseInvalidatedError, isAgentDirectoryCopy } from "../agent-directory-working-copies.js";
import { collectStoppedInstructionCopyWithRetries, instructionWorkingCopyGuidance, type agentInstructionWorkingCopyService } from "../agent-instruction-working-copies.js";
import { claimWarmNativeInstructionCopy, nativeSessionWorkspaceScope, reserveWarmNativeInstructionDirectory } from "../native-runtime/index.js";
import { parseNativeExecutionInput } from "../../vendor/paperclip-runner/index.js";
import { supportsNativeWarmFiles } from "../native-runtime/native-warm-capability.js";
import type { HeartbeatRuntimeSelectionInput } from "./runtime-selection.js";
import type { createHeartbeatLifecycle } from "./run-lifecycle.js";
import type { EffectiveRunSessionConfigMetadata } from "./workspaces.js";

type Copies = ReturnType<typeof agentInstructionWorkingCopyService>;
type Selection = HeartbeatRuntimeSelectionInput;
type AppendRunEvent = ReturnType<typeof createHeartbeatLifecycle>["appendRunEvent"];

function readNonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/**
 * Agent-file saves that a stopped run still owes, by agent.
 *
 * A run that is stopped (for example cancelled because it handed its task on)
 * is terminal at once, and the agent's next queued run starts right away. The
 * stopped run's agent files are read later: only once its provider process has
 * provably ended, which on a remote target takes a while. A next run that
 * restored its copy in between would start from the folder without those
 * edits, and the two saves would then replace each other's files (the last
 * sync wins), in either order. So before a run restores its copy it waits, for
 * a bounded time, for the saves that earlier, already ended runs of the same
 * agent still owe.
 *
 * The wait is a promise the owing run settles, not a poll, and it is
 * process-local on purpose: it orders two executors of one controller and
 * grants nothing. A run that stops waiting restores the last saved folder,
 * which is what every run did before. Runs that are still running are
 * concurrent work, not earlier work, and are never waited for.
 */
type RunRef = { companyId: string; agentId: string; id: string };
type OwedAgentFileSave = { settled: Promise<void>; settle: () => void };
const owedAgentFileSaves = new Map<string, Map<string, OwedAgentFileSave>>();
const agentFilesKey = (run: Pick<RunRef, "companyId" | "agentId">) => `${run.companyId}:${run.agentId}`;
const ENDED_RUN_STATUSES = ["succeeded", "failed", "cancelled", "timed_out", "interrupted"];
/** Covers the wait for a remote process to end (45 s by default) and the transfer that follows. */
const OWED_AGENT_FILE_SAVE_WAIT_MS = 90_000;

function owedAgentFileSaveWaitMs(): number {
  const configured = Number(process.env.PAPERCLIP_AGENT_FILE_SAVE_WAIT_MS);
  return Number.isFinite(configured) && configured >= 0 ? configured : OWED_AGENT_FILE_SAVE_WAIT_MS;
}

function oweAgentFileSave(run: RunRef) {
  const key = agentFilesKey(run);
  const owed = owedAgentFileSaves.get(key) ?? new Map<string, OwedAgentFileSave>();
  if (owed.has(run.id)) return;
  let settle!: () => void;
  const settled = new Promise<void>((resolve) => { settle = resolve; });
  owed.set(run.id, { settled, settle });
  owedAgentFileSaves.set(key, owed);
}

/** The run's copy is settled one way or the other: saved, reported lost, or left to recovery. Safe to repeat. */
export function settleOwedAgentFileSave(run: RunRef) {
  const key = agentFilesKey(run);
  const owed = owedAgentFileSaves.get(key);
  const entry = owed?.get(run.id);
  if (!owed || !entry) return;
  owed.delete(run.id);
  if (owed.size === 0) owedAgentFileSaves.delete(key);
  entry.settle();
}

/** Waits for the saves that ended runs of this agent still owe. Returns the runs waited for and whether the wait gave up. */
export async function awaitOwedAgentFileSaves(db: Db, run: RunRef, timeoutMs = owedAgentFileSaveWaitMs()) {
  const owed = [...(owedAgentFileSaves.get(agentFilesKey(run)) ?? [])].filter(([runId]) => runId !== run.id);
  if (owed.length === 0) return { runIds: [] as string[], timedOut: false };
  const ended = new Set((await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, run.companyId), eq(heartbeatRuns.agentId, run.agentId),
    inArray(heartbeatRuns.id, owed.map(([runId]) => runId)), inArray(heartbeatRuns.status, ENDED_RUN_STATUSES),
  ))).map((row) => row.id));
  const waited = owed.filter(([runId]) => ended.has(runId));
  if (waited.length === 0) return { runIds: [] as string[], timedOut: false };
  let timer: NodeJS.Timeout | undefined;
  const timedOut = await Promise.race([
    Promise.all(waited.map(([, entry]) => entry.settled)).then(() => false),
    new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(true), timeoutMs); }),
  ]);
  if (timer) clearTimeout(timer);
  return { runIds: waited.map(([runId]) => runId), timedOut };
}

/** A failed cleanup is deferred once per run; it cannot replace the run result. */
export function createHeartbeatInstructionCopyRelease(
  instructionCleanupRun: Selection["run"],
  instructionCopies: Pick<Copies, "release">,
  appendRunEvent: AppendRunEvent,
) {
  let instructionCleanupDeferred = false;
  const releaseInstructionCopy = async () => {
    // Cleanup is retried from the durable working-copy receipt by the
    // recovery sweep. It must not replace the provider result (or prevent
    // lease release), and a timeout must not be repeated in outer teardown.
    if (instructionCleanupDeferred) return;
    try {
      await instructionCopies.release(instructionCleanupRun.companyId, instructionCleanupRun.id);
    } catch (err) {
      instructionCleanupDeferred = true;
      logger.warn({ err, runId: instructionCleanupRun.id }, "Agent file cleanup deferred; run outcome preserved");
      await appendRunEvent(instructionCleanupRun, {
        eventType: "instruction_cleanup",
        stream: "system",
        level: "warn",
        message: "Agent file cleanup was deferred. The run outcome and file-save receipt are unchanged.",
        payload: { state: "deferred" },
      }).catch((eventError) => {
        logger.warn({ err: eventError, runId: instructionCleanupRun.id }, "Failed to record deferred agent file cleanup");
      });
    }
  };
  return releaseInstructionCopy;
}

interface InstructionWorkingCopyInput {
  observabilityCompatibilityKey?: string;
  db: Db;
  instructionCopies: Copies;
  // The executor replaces its run row before preparation. Callbacks must see it.
  readRun: () => Selection["run"];
  agent: Selection["agent"];
  context: Selection["task"]["context"];
  session: {
    taskSession: { lastRunId: string | null } | null;
    taskSessionForRun: Selection["session"]["taskSessionForRun"];
    sessionConfigMetadata: EffectiveRunSessionConfigMetadata;
  };
  workspace: Pick<Selection["workspace"], "executionTarget" | "executionWorkspace" | "persistedExecutionWorkspace">;
  appendRunEvent: AppendRunEvent;
}

/** Per-run copy, receipt, and warm ownership; the executor orders final releases. */
export function createHeartbeatInstructionWorkingCopy(input: InstructionWorkingCopyInput) {
  const { db, instructionCopies, readRun, agent, context, appendRunEvent } = input;
  const { taskSession, taskSessionForRun, sessionConfigMetadata } = input.session;
  const { executionTarget, executionWorkspace, persistedExecutionWorkspace } = input.workspace;
  let releaseWarmInstructionPreparation: (() => Promise<void>) | null = null;
  let nativeInstructionReservation: Awaited<ReturnType<typeof reserveWarmNativeInstructionDirectory>> = null;
  let instructionCopy: Awaited<ReturnType<typeof instructionCopies.prepare>> = null;
  let instructionSave: Record<string, unknown> | null = null;
  const task = executionTarget?.kind === "remote" && executionTarget.transport === "sandbox" ? executionTarget.runnerTask : undefined;
  const instructionPreparationKey = createHash("sha256").update(JSON.stringify({
    adapterType: agent.adapterType, adapterConfig: agent.adapterConfig, runtimeConfig: agent.runtimeConfig, sessionConfigMetadata,
    duplexBridge: adapterExecutionTargetEnablesSandboxDuplexBridge(executionTarget),
    workspace: nativeSessionWorkspaceScope({
      binding: { runId: readRun().id, executionWorkspaceId: persistedExecutionWorkspace?.id ?? readRun().id },
      workspace: executionWorkspace,
    }), cwd: executionWorkspace.cwd,
  })).digest("hex");
  const recordInstructionSave = async (saved: NonNullable<Awaited<ReturnType<typeof instructionCopies.get>>>) => {
    const receipt = parseObject(saved.receipt);
    const storageWarning = readNonEmptyString(receipt.storageWarning);
    const state = saved.errorCode === "AGENT_FILES_CHECKPOINT_UNSTABLE" ? "pending_collection"
      : saved.state === "warm_saved" ? readNonEmptyString(receipt.checkpointState) ?? "saved" : saved.state;
    instructionSave = { state, entryFile: saved.entryFile,
      ...(isAgentDirectoryCopy(saved) ? { contract: "agent_files", appliedCandidateHash: saved.candidateHash, checkpointStats: receipt.checkpointStats }
        : { revisionId: parseObject(receipt.revision).id ?? null }), storageWarning, errorCode: saved.errorCode, errorMessage: saved.errorMessage };
    await appendRunEvent(readRun(), { eventType: "instruction_save", stream: "system",
      level: !saved.errorCode && !storageWarning && ["saved", "unchanged", "resolved"].includes(state) ? "info" : "warn",
      message: storageWarning ?? (state === "saved" ? "Agent files saved."
        : state === "unchanged" ? "Instruction working copy is unchanged."
          : saved.errorMessage ?? "Instruction edits were not saved."), payload: instructionSave });
  };
  const collectStoppedInstructions = async () => {
    if (!instructionCopy) return;
    try {
      const saved = await collectStoppedInstructionCopyWithRetries(() => instructionCopies.collectStopped({
        companyId: agent.companyId, runId: readRun().id, target: executionTarget,
      }));
      if (!saved) return;
      if (saved.state !== "superseded") await recordInstructionSave(saved);
    } finally {
      // Saved, unchanged or failed: the folder now holds what this run can give.
      settleOwedAgentFileSave(readRun());
    }
  };
  /**
   * Teardown step for a provider that ended without a stop receipt on an SSH
   * host: its client was killed (Stop, a timeout) or lost the connection, so
   * the adapter could not collect. The adapter is done by now, and with it the
   * workspace copy-back that also ends what still runs from the run's scratch
   * directory. If the host confirms that the provider's process has ended, the
   * ordinary stopped collection runs: the edits are saved and the copy leaves
   * the host. Without that yes nothing changes and the loss report follows.
   */
  const collectAfterRemoteStop = async (settledRun: { status: string; errorCode: string | null } | null) => {
    try {
      if (!instructionCopy || !isAgentDirectoryCopy(instructionCopy)) return;
      if (executionTarget?.kind !== "remote" || executionTarget.transport !== "ssh") return;
      // A server that is shutting down cannot wait for the host.
      if (settledRun?.status === "interrupted" && settledRun.errorCode === "server_shutdown_interrupted") return;
      const current = await instructionCopies.get(agent.companyId, readRun().id);
      if (!current || current.processStoppedAt || !["prepared", "pending_collection"].includes(current.state)) return;
      if (!await instructionCopies.confirmRemoteStop({ companyId: agent.companyId, runId: readRun().id, target: executionTarget })) return;
      await collectStoppedInstructions();
      // The adapter's result is already settled; keep the receipt on the run.
      if (instructionSave) {
        await db.update(heartbeatRuns).set({ resultJson: sql`coalesce(${heartbeatRuns.resultJson}, '{}'::jsonb) || ${JSON.stringify({ instructionSave })}::jsonb` }).where(eq(heartbeatRuns.id, readRun().id));
      }
    } finally {
      // This was the executor's last chance to read the copy, on any target.
      // A later run of the agent has nothing left to wait for.
      settleOwedAgentFileSave(readRun());
    }
  };
  const nativeInstructionWorkingCopy = () => instructionCopy ? {
    ...(isAgentDirectoryCopy(instructionCopy) ? { runId: readRun().id, preparationKey: instructionPreparationKey } : {}),
    root: instructionCopy.executionRoot,
    ...(instructionCopy.receipt?.warm === true ? { checkpointWarm: async () => {
      const saved = await instructionCopies.checkpointWarm({ companyId: agent.companyId, runId: readRun().id, target: executionTarget });
      if (saved) await recordInstructionSave(saved);
      return saved?.state === "warm_saved" && saved.errorCode === null;
    } } : {}),
    hasChanges: () => instructionCopies.hasChanges({ companyId: agent.companyId, runId: readRun().id, target: executionTarget }),
    collectStopped: collectStoppedInstructions,
    retirementFailed: async () => { await instructionCopies.reportRetirementUnconfirmed(agent.companyId, readRun().id); },
  } : undefined;

  async function prepare({ runtimeConfig, nativeRuntimeResolution, hasInstructionFilesystem }: {
    runtimeConfig: Record<string, unknown>;
    nativeRuntimeResolution: Selection["nativeRuntimeResolution"];
    hasInstructionFilesystem: boolean;
  }) {
    if (hasInstructionFilesystem && !task) {
      try {
        // An ended run of this agent may still owe its save. Restore after it,
        // so this run starts from those edits instead of racing them. The
        // order is a courtesy between runs: failing to wait never fails a run.
        const owed = await awaitOwedAgentFileSaves(db, readRun()).catch((error) => {
          logger.warn({ runId: readRun().id, agentId: agent.id, err: error }, "Could not wait for an earlier run's agent-file save");
          return { runIds: [] as string[], timedOut: false };
        });
        if (owed.timedOut) {
          logger.warn({ runId: readRun().id, agentId: agent.id, waitedForRunIds: owed.runIds }, "An earlier run's agent files were not saved in time; restoring the last saved agent folder");
          await appendRunEvent(readRun(), { eventType: "instruction_save", stream: "system", level: "warn",
            message: "An earlier run's agent-file changes were not saved in time. This run starts from the last saved agent folder.",
            payload: { state: "prepared", code: "AGENT_FILES_EARLIER_SAVE_PENDING", runIds: owed.runIds } }).catch((error) => {
            logger.warn({ runId: readRun().id, err: error }, "Could not record the agent-file save wait");
          });
        }
        // Missing contract fields on a restored session mean the deployed
        // legacy format. New sessions opt into whole-directory persistence.
        const priorFileRun = taskSession?.lastRunId
          ? await db.select({ profile: heartbeatRuns.runnerProfileJson }).from(heartbeatRuns).where(and(
              eq(heartbeatRuns.id, taskSession.lastRunId), eq(heartbeatRuns.companyId, agent.companyId), eq(heartbeatRuns.agentId, agent.id))).then(rows => rows[0])
          : null;
        const savedFileInput = parseObject(parseObject(readRun().runnerProfileJson).nativeExecutionInput);
        const priorFileInput = Object.keys(savedFileInput).length ? savedFileInput : parseObject(parseObject(priorFileRun?.profile).nativeExecutionInput);
        const priorWorkingCopy = parseObject(parseObject(parseObject(priorFileInput.runtimeContext).instructions).workingCopy);
        const warmFiles = nativeRuntimeResolution.kind === "native" && (supportsNativeWarmFiles({ ...nativeRuntimeResolution.profile, acpxAgent: parseObject(agent.adapterConfig).acpxAgent }) ||
          (nativeRuntimeResolution.profile.backend === "acpx_runtime" && parseObject(agent.adapterConfig).acpxAgent === "cursor")) &&
          (executionTarget?.kind === "remote" && executionTarget.transport === "sandbox"
            ? executionTarget.runnerLifecyclePolicy?.mode === "warm"
            : parseObject(agent.adapterConfig).lifecycleMode === "warm");
        if (warmFiles && taskSessionForRun?.lastRunId) {
          nativeInstructionReservation = await reserveWarmNativeInstructionDirectory({ companyId: agent.companyId, agentId: agent.id,
            previousRunId: taskSessionForRun.lastRunId, runId: readRun().id, target: executionTarget,
            observabilityCompatibilityKey: input.observabilityCompatibilityKey,
            canReuse: () => instructionCopies.canReuseWarm(agent.companyId, agent.id, taskSessionForRun!.lastRunId!),
          });
        }
        if (!warmFiles && nativeRuntimeResolution.kind === "native" && priorWorkingCopy.kind === "agent_files" && taskSession) {
          releaseWarmInstructionPreparation = await claimWarmNativeInstructionCopy({
            observabilityCompatibilityKey: input.observabilityCompatibilityKey,
            priorExecution: parseNativeExecutionInput(priorFileInput), companyId: agent.companyId, agentId: agent.id,
            executionWorkspaceId: persistedExecutionWorkspace?.id ?? readRun().id, workspace: executionWorkspace,
            environmentId: executionTarget?.environmentId ?? null, runId: readRun().id, preparationKey: instructionPreparationKey, forceRetirement: !taskSessionForRun,
            adopt: async previousRunId => {
              instructionCopy = await instructionCopies.adopt({ companyId: agent.companyId, agentId: agent.id,
                runId: readRun().id, previousRunId, target: executionTarget, cwd: executionWorkspace.cwd, allowRetirementHandoff: true });
              return nativeInstructionWorkingCopy() ?? null;
            },
          });
          // A collection-only handoff was retired. Re-enter normal
          // preparation instead of composing a root already collected.
          if (!releaseWarmInstructionPreparation) instructionCopy = null;
        }
        const prepareInstructions = (reuseRunId?: string) => instructionCopies.prepare({
          companyId: agent.companyId, agentId: agent.id, runId: readRun().id,
          target: executionTarget, cwd: executionWorkspace.cwd,
          legacy: Object.keys(priorFileInput).length > 0 && priorWorkingCopy.kind !== "agent_files",
          warm: warmFiles, reuseRunId,
          onWarmHandoff: copy => {
            instructionCopy = copy;
            nativeInstructionReservation?.adopt(copy.executionRoot, collectStoppedInstructions);
          },
        });
        try {
          instructionCopy ??= await prepareInstructions(nativeInstructionReservation?.reuseRunId);
        } catch (error) {
          if (!(error instanceof AgentDirectoryReuseInvalidatedError)) throw error;
          // prepare has released its canonical lock. Retirement can now
          // collect under that same lock before a fresh restore starts.
          await nativeInstructionReservation?.release();
          nativeInstructionReservation = null;
          instructionCopy = await prepareInstructions();
        }
      } catch (error) {
        if ((error as { status?: number }).status !== 403) throw error;
        // Missing write identity must not break a background run's read-only
        // prompt. It must also never imply that ordinary file edits will save.
        await appendRunEvent(readRun(), { eventType: "instruction_save", stream: "system", level: "warn",
          message: "Persistent instruction editing is unavailable. Use an authenticated user with instruction edit access and a managed instruction bundle.",
          payload: { state: "unavailable", code: "INSTRUCTION_COPY_UNAVAILABLE" } });
        const guidance = "No editable agent instruction working copy is registered for this turn. Use authenticated agent file tools for persistent edits; do not edit a private copy named in an earlier turn or claim its changes will persist.";
        for (const key of ["paperclipTaskMarkdown", "paperclipTaskMarkdownCompact"]) {
          context[key] = [readNonEmptyString(context[key]), guidance].filter(Boolean).join("\n\n");
        }
      }
      if (instructionCopy) {
        const storageWarning = readNonEmptyString(instructionCopy.receipt?.storageWarning);
        if (storageWarning) {
          instructionSave = { state: "prepared", contract: "agent_files", storageWarning };
          // This is an advisory on the run, never an agent pause, execution
          // failure, or scheduling gate. Keep it visible while work runs.
          await db.update(heartbeatRuns).set({ resultJson: sql`coalesce(${heartbeatRuns.resultJson}, '{}'::jsonb) || ${JSON.stringify({ instructionSave })}::jsonb` }).where(eq(heartbeatRuns.id, readRun().id));
          await appendRunEvent(readRun(), { eventType: "instruction_save", stream: "system", level: "warn",
            message: storageWarning, payload: instructionSave });
        }
        runtimeConfig = { ...runtimeConfig, instructionsFilePath: path.join(instructionCopy.localRoot, instructionCopy.entryFile) };
        if (isAgentDirectoryCopy(instructionCopy)) {
          const workspace = parseObject(context.paperclipWorkspace);
          context.paperclipWorkspace = { ...workspace, agentHome: instructionCopy.executionRoot,
            // Keep the pre-existing permission root stable for ACP session
            // identity. The per-run copy is already under the company root.
            agentHomeForPermissions: workspace.agentHome,
          };
        }
        const guidance = instructionWorkingCopyGuidance(instructionCopy);
        for (const key of ["paperclipTaskMarkdown", "paperclipTaskMarkdownCompact"]) {
          context[key] = [readNonEmptyString(context[key]), guidance].filter(Boolean).join("\n\n");
        }
        // A stopped-provider copy is saved by this executor, at the provider's
        // stop or in its teardown, which can be after the run's terminal
        // status. A native session owns its copy across runs and settles it
        // through its own lifecycle.
        if (isAgentDirectoryCopy(instructionCopy) && nativeRuntimeResolution.kind !== "native") oweAgentFileSave(readRun());
      }
    }
    return runtimeConfig;
  }

  return {
    prepare,
    collectStoppedInstructions,
    collectAfterRemoteStop,
    nativeInstructionWorkingCopy,
    get instructionCopy() { return instructionCopy; },
    getInstructionSave: () => instructionSave,
    // These getters remain usable after partial acquisition failures.
    get nativeInstructionReservation() { return nativeInstructionReservation; },
    get releaseWarmInstructionPreparation() { return releaseWarmInstructionPreparation; },
  };
}
