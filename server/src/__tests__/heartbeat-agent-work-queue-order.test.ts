import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  agents,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  heartbeatRuns,
  issueRelations,
  issues,
} from "@paperclipai/db";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";
import { heartbeatService } from "../services/heartbeat.ts";
import { agentWorkService } from "../services/agent-work.js";
import { runningProcesses } from "../adapters/index.ts";

/**
 * Characterization: "Ajanların işleri" says each queued run's place in its
 * agent's queue (`queuePosition`), and `dispatchOrder` in
 * services/agent-work.ts repeats by hand the order in which queue dispatch
 * starts runs (heartbeat/queue.ts, startNextQueuedRunForAgent). This suite
 * feeds the same stored queued runs to both and fails when they differ, so a
 * change of the dispatch ranking cannot silently leave the page saying the
 * wrong place in line.
 *
 * The heartbeat is only driven through its public `resumeQueuedRunsForAgent`
 * (no heartbeat code changes, rules/heartbeat-execution-boundaries.mdc). The
 * agent may run every queued run at once, so one dispatch pass claims them in
 * its own order and returns them in that order; the adapter is a stand-in that
 * holds each run until the suite ends. Runs whose task still waits for an
 * unfinished task rank last in both; dispatch cancels them at its gate instead
 * of starting them. Not covered here, because the page does not model them:
 * the worktree cutoff (it filters runs, it does not order them) and the short
 * workspace-finalize barrier of a blocker that just finished.
 *
 * Where the task id is read: the page reads the run's task column first, then
 * the context's `issueId`; dispatch reads only the context. One run here has
 * an empty column and its task only in the context (as when the task column
 * was cleared), so both must rank it by that task. A column that names a task
 * the context does not is not tested: every insert path writes the column
 * from the context.
 */

const adapter = vi.hoisted(() => ({
  pending: new Map<string, () => void>(),
  calls: [] as string[],
  autoRelease: false,
}));

const mockAdapterExecute = vi.hoisted(() =>
  vi.fn(async (raw: unknown) => {
    const ctx = raw as { runId: string };
    adapter.calls.push(ctx.runId);
    if (!adapter.autoRelease) {
      await new Promise<void>((resolve) => adapter.pending.set(ctx.runId, resolve));
    }
    return {
      exitCode: 0,
      signal: null,
      timedOut: false,
      errorMessage: null,
      summary: "Queue order test run.",
      provider: "test",
      model: "test-model",
    };
  }),
);

vi.mock("../adapters/index.ts", async () => {
  const actual = await vi.importActual<typeof import("../adapters/index.ts")>("../adapters/index.ts");
  return {
    ...actual,
    getServerAdapter: vi.fn(() => ({ supportsLocalAgentJwt: false, execute: mockAdapterExecute })),
  };
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres agent work queue order tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const MINUTE_MS = 60_000;
const OWNER = "queue-order-owner";

async function waitFor(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

describeEmbeddedPostgres("queued runs: the agent work page's place in line matches queue dispatch", () => {
  let db!: ReturnType<typeof createDb>;
  let heartbeat!: ReturnType<typeof heartbeatService>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  const companyId = randomUUID();
  let agentId = "";
  let sequence = 0;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-agent-work-queue-order-");
    db = createDb(tempDb.connectionString);
    heartbeat = heartbeatService(db);
    await db.insert(authUsers).values({ id: OWNER, name: "Owner", email: "owner@example.test", createdAt: new Date(), updatedAt: new Date() });
    // A company without rooms: no chat lane, so only the hand-copied ranking decides the order.
    await db.insert(companies).values({
      id: companyId,
      name: "Queue order",
      issuePrefix: `Q${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`,
      requireBoardApprovalForNewAgents: false,
      defaultResponsibleUserId: OWNER,
    });
    await db.insert(companyMemberships).values({
      companyId,
      principalType: "user",
      principalId: OWNER,
      status: "active",
      membershipRole: "owner",
    });
    const [agent] = await db
      .insert(agents)
      .values({
        companyId,
        name: "Planner",
        role: "engineer",
        status: "idle",
        adapterType: "codex_local",
        adapterConfig: {},
        permissions: {},
        // Room for every queued run at once: one dispatch pass claims them all, in its own order.
        runtimeConfig: { heartbeat: { wakeOnDemand: true, maxConcurrentRuns: 50 } },
      })
      .returning();
    agentId = agent!.id;
  }, 60_000);

  afterAll(async () => {
    adapter.autoRelease = true;
    for (const release of adapter.pending.values()) release();
    adapter.pending.clear();
    if (db) {
      await waitFor(async () => {
        const active = await db
          .select({ id: heartbeatRuns.id })
          .from(heartbeatRuns)
          .where(and(eq(heartbeatRuns.companyId, companyId), inArray(heartbeatRuns.status, ["queued", "running"])));
        return active.length === 0;
      }, 15_000);
      await db
        .update(heartbeatRuns)
        .set({ status: "cancelled", finishedAt: new Date() })
        .where(and(eq(heartbeatRuns.companyId, companyId), inArray(heartbeatRuns.status, ["queued", "running"])));
      await heartbeat.drainActiveRunExecutions();
    }
    runningProcesses.clear();
    await tempDb?.cleanup();
  }, 60_000);

  async function task(title: string, values: { status?: string; priority?: string; assigneeAgentId?: string | null } = {}) {
    sequence += 1;
    const [row] = await db
      .insert(issues)
      .values({
        companyId,
        title,
        identifier: `QO-${sequence}`,
        status: values.status ?? "todo",
        priority: values.priority ?? "medium",
        assigneeAgentId: values.assigneeAgentId === undefined ? agentId : values.assigneeAgentId,
        responsibleUserId: OWNER,
      })
      .returning();
    return row!;
  }

  async function blocks(blockerId: string, blockedId: string) {
    await db.insert(issueRelations).values({ companyId, issueId: blockerId, relatedIssueId: blockedId, type: "blocks" });
  }

  /** Readable names for the runs, so a failure says which run moved. */
  const labels = new Map<string, string>();
  const named = (ids: string[]) => ids.map((id) => labels.get(id) ?? id);

  /**
   * A queued run as the wake queue stores it: on a task (its id in the column and the context), or on none.
   * `contextOnly`: the task id is only in the context, the column is empty.
   */
  async function queuedRun(label: string, issueId: string | null, minutesAgo: number, options: { contextOnly?: boolean } = {}) {
    const [run] = await db
      .insert(heartbeatRuns)
      .values({
        companyId,
        agentId,
        status: "queued",
        scopeKind: issueId ? "issue" : "company",
        issueId: options.contextOnly ? null : issueId,
        invocationSource: issueId ? "assignment" : "on_demand",
        contextSnapshot: issueId
          ? { issueId, taskKey: issueId, wakeReason: "issue_assigned" }
          : { wakeReason: "manual" },
        createdAt: new Date(Date.now() - minutesAgo * MINUTE_MS),
      })
      .returning();
    labels.set(run!.id, label);
    return run!;
  }
  async function statusOf(runId: string) {
    const [row] = await db.select({ status: heartbeatRuns.status }).from(heartbeatRuns).where(eq(heartbeatRuns.id, runId));
    return row?.status ?? null;
  }

  it("starts the queued runs in the order the page shows, and leaves the waiting tasks' runs last", async () => {
    const openBlocker = await task("Unfinished blocker", { assigneeAgentId: null });
    const doneBlocker = await task("Finished blocker", { status: "done", assigneeAgentId: null });
    const cancelledBlocker = await task("Cancelled blocker", { status: "cancelled", assigneeAgentId: null });

    const todoLow = await task("Todo, low", { priority: "low" });
    const inProgressLow = await task("In progress, low", { status: "in_progress", priority: "low" });
    const todoCritical = await task("Todo, critical", { priority: "critical" });
    const waitingHigh = await task("Waits for a task, high", { priority: "high" });
    await blocks(openBlocker.id, waitingHigh.id);
    const inProgressCritical = await task("In progress, critical", { status: "in_progress", priority: "critical" });
    const todoMediumOlder = await task("Todo, medium, older", { priority: "medium" });
    const todoCriticalOlder = await task("Todo, critical, older", { priority: "critical" });
    const readyAfterDone = await task("Its blocker finished, high", { priority: "high" });
    await blocks(doneBlocker.id, readyAfterDone.id);
    const readyAfterCancel = await task("Its blocker was cancelled, low", { priority: "low" });
    await blocks(cancelledBlocker.id, readyAfterCancel.id);
    const waitingInProgress = await task("In progress but waits for a task, critical", { status: "in_progress", priority: "critical" });
    await blocks(openBlocker.id, waitingInProgress.id);
    const contextOnlyInProgress = await task("In progress, high, task only in the run's context", {
      status: "in_progress",
      priority: "high",
    });

    await queuedRun("todo-low", todoLow.id, 20);
    await queuedRun("in-progress-low", inProgressLow.id, 19);
    await queuedRun("todo-critical", todoCritical.id, 18);
    await queuedRun("no-task", null, 17);
    const waitingRun = await queuedRun("waits-high", waitingHigh.id, 16);
    await queuedRun("in-progress-critical", inProgressCritical.id, 15);
    await queuedRun("todo-medium-older", todoMediumOlder.id, 25);
    await queuedRun("todo-critical-older", todoCriticalOlder.id, 24);
    await queuedRun("ready-after-done", readyAfterDone.id, 14);
    await queuedRun("ready-after-cancel", readyAfterCancel.id, 13);
    const waitingInProgressRun = await queuedRun("in-progress-waits-critical", waitingInProgress.id, 12);
    await queuedRun("no-task-newer", null, 11);
    // Ranked as a run without a task if either side read only the column.
    await queuedRun("context-only-in-progress-high", contextOnlyInProgress.id, 10, { contextOnly: true });

    // What the page says, read before anything starts.
    const page = await agentWorkService(db).overview(companyId);
    const planner = page.agents.find((entry) => entry.id === agentId)!;
    const queued = planner.activeRuns.filter((run) => run.status === "queued");
    expect(queued).toHaveLength(13);
    const pageOrder = [...queued].sort((a, b) => a.queuePosition! - b.queuePosition!).map((run) => run.id);
    expect(queued.map((run) => run.queuePosition).sort((a, b) => a! - b!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);

    // What queue dispatch does with the same runs: one pass claims every run it may start, in its own order.
    const claimed = await heartbeat.resumeQueuedRunsForAgent(companyId, agentId);
    const dispatchOrder = claimed.map((run) => run.id);
    expect(named(dispatchOrder)).toEqual(named(pageOrder.slice(0, dispatchOrder.length)));

    // The runs of tasks that still wait for an unfinished task come last on the page; dispatch never starts them.
    const notStarted = pageOrder.slice(dispatchOrder.length);
    expect(named(notStarted).sort()).toEqual(named([waitingRun.id, waitingInProgressRun.id]).sort());
    for (const id of notStarted) expect(await statusOf(id)).toBe("cancelled");

    // The ranking both follow, spelled out: an in-progress task first, then other ready tasks, then runs without
    // a task, then tasks that wait; within each, the task's priority, then the oldest run. The run whose task is
    // only in its context ranks by that task.
    expect(named(pageOrder)).toEqual([
      "in-progress-critical",
      "context-only-in-progress-high",
      "in-progress-low",
      "todo-critical-older",
      "todo-critical",
      "ready-after-done",
      "todo-medium-older",
      "todo-low",
      "ready-after-cancel",
      "no-task",
      "no-task-newer",
      "in-progress-waits-critical",
      "waits-high",
    ]);

    // Every claimed run really started (the stand-in adapter holds it).
    expect(await waitFor(async () => dispatchOrder.every((id) => adapter.pending.has(id)))).toBe(true);
  }, 60_000);
});
