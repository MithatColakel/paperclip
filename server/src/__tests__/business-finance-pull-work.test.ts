import { afterEach, describe, expect, it, vi } from "vitest";
import { installDatabaseWorkSignals } from "../../../packages/db/src/work-signals.js";
import { createDeliveryWorkCoordinator } from "../services/delivery-work-coordinator.js";
import { DELIVERY_QUEUES, notifyDeliveryWork } from "../services/delivery-work-notifications.js";
import { idleWorkSnapshot } from "../services/task-admission.js";
import { notifyBusinessPullSchedule } from "../services/business-finance/pull-notifications.js";
import { BUSINESS_PULL_OVERDUE_CLAMP_MS, BUSINESS_PULL_RETRY_MS, registerBusinessFinancePullWork } from "../services/business-finance/pull-work.js";

const coordinators: ReturnType<typeof createDeliveryWorkCoordinator>[] = [];
afterEach(async () => {
  for (const coordinator of coordinators.splice(0)) await coordinator.stop();
  vi.useRealTimers();
});

const START = Date.parse("2026-11-28T00:00:00.000Z");
const ISTANBUL_SEVEN = Date.parse("2026-11-28T04:00:00.000Z");
const DAY = 86_400_000;

function fixture(deadline: number | null) {
  vi.useFakeTimers();
  vi.setSystemTime(START);
  const execute = vi.fn(async () => [{ xid: "42", status: "committed" }]);
  const owner = installDatabaseWorkSignals({
    execute,
    // The explicit return type breaks the owner ↔ transaction inference cycle (TS7022/TS7023), as in
    // execution-control-work.test.ts.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async transaction(callback: (tx: any) => Promise<any>): Promise<any> {
      return callback({ execute, transaction: owner.transaction });
    },
  });
  let canRun = true;
  const errors = vi.fn();
  const coordinator = createDeliveryWorkCoordinator({ owner, canRun: () => canRun, canReconcile: () => true, onError: errors });
  coordinators.push(coordinator);
  const state = { deadline, failRead: false };
  const service = {
    runDue: vi.fn(async (_signal: AbortSignal) => {}),
    nextDeadline: vi.fn(async () => {
      if (state.failRead) {
        state.failRead = false;
        throw new Error("synthetic database outage");
      }
      return state.deadline;
    }),
  };
  const worker = registerBusinessFinancePullWork(coordinator, service);
  return { owner, coordinator, worker, service, state, errors, setCanRun: (value: boolean) => { canRun = value; } };
}

describe("finance pull worker wiring (doc/business-finance.md §8.3)", () => {
  it("keeps no timer and makes no calls when no source is connected", async () => {
    const f = fixture(null);
    await f.worker.ready;
    expect(f.coordinator.nextWakeAt()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(2 * DAY);
    expect(f.service.runDue).toHaveBeenCalledTimes(1);
    expect(f.service.nextDeadline).toHaveBeenCalledTimes(1);
    expect(idleWorkSnapshot().active).toBe(0);
  });

  it("runs at the stored 07:00 Istanbul deadline and is quiet until the next one", async () => {
    const f = fixture(ISTANBUL_SEVEN);
    await f.worker.ready;
    expect(f.coordinator.nextWakeAt()).toBe(ISTANBUL_SEVEN);
    f.service.runDue.mockImplementation(async () => { f.state.deadline = (f.state.deadline ?? 0) + DAY; });
    await vi.advanceTimersByTimeAsync(ISTANBUL_SEVEN - START - 1);
    expect(f.service.runDue).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(f.service.runDue).toHaveBeenCalledTimes(2);
    expect(f.coordinator.nextWakeAt()).toBe(ISTANBUL_SEVEN + DAY);
    expect(idleWorkSnapshot().active).toBe(0);
    await vi.advanceTimersByTimeAsync(DAY - 60_000);
    expect(f.service.runDue).toHaveBeenCalledTimes(2);
    expect(f.service.nextDeadline).toHaveBeenCalledTimes(2);
  });

  it("holds an open producer and is re-armed by its commit", async () => {
    const f = fixture(null);
    await f.worker.ready;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const open = f.owner.transaction(async (tx: object) => {
      await notifyBusinessPullSchedule(tx);
      await held;
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(f.service.runDue).toHaveBeenCalledTimes(1);
    expect(idleWorkSnapshot().active).toBeGreaterThan(0);
    f.state.deadline = Date.now();
    f.service.runDue.mockImplementation(async () => { f.state.deadline = null; });
    release();
    await open;
    await vi.advanceTimersByTimeAsync(1);
    expect(f.service.runDue).toHaveBeenCalledTimes(2);
    expect(f.coordinator.nextWakeAt()).toBeNull();
    expect(idleWorkSnapshot().active).toBe(0);
  });

  it("keeps a wake that lands during idle drain without querying, and runs it on resume", async () => {
    const f = fixture(null);
    await f.worker.ready;
    f.setCanRun(false);
    await f.owner.transaction((tx: object) => notifyBusinessPullSchedule(tx));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(f.service.runDue).toHaveBeenCalledTimes(1);
    expect(f.service.nextDeadline).toHaveBeenCalledTimes(1);
    f.setCanRun(true);
    await vi.advanceTimersByTimeAsync(BUSINESS_PULL_RETRY_MS);
    expect(f.service.runDue).toHaveBeenCalledTimes(2);
  });

  it("retries an infrastructure failure after 60 seconds, not in a loop", async () => {
    const f = fixture(null);
    await f.worker.ready;
    f.state.failRead = true;
    await f.owner.transaction((tx: object) => notifyDeliveryWork(tx, DELIVERY_QUEUES.businessFinancePulls));
    await vi.advanceTimersByTimeAsync(1);
    expect(f.errors).toHaveBeenCalledTimes(1);
    expect(f.service.runDue).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(BUSINESS_PULL_RETRY_MS - 2);
    expect(f.service.runDue).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2);
    expect(f.service.runDue).toHaveBeenCalledTimes(3);
  });

  it("clamps an overdue deadline instead of running in a tight loop", async () => {
    const f = fixture(START - 1_000);
    await f.worker.ready;
    expect(f.coordinator.nextWakeAt()).toBe(START + BUSINESS_PULL_OVERDUE_CLAMP_MS);
  });

  it("does not hold up another queue while a pull is slow", async () => {
    const f = fixture(null);
    let finish!: () => void;
    f.service.runDue.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const other = { retryMs: 5_000, run: vi.fn(async () => {}), hasPending: vi.fn(async () => false) };
    await f.coordinator.register(DELIVERY_QUEUES.feedback, other).ready;
    await f.owner.transaction((tx: object) => notifyDeliveryWork(tx, DELIVERY_QUEUES.feedback));
    await vi.advanceTimersByTimeAsync(1);
    expect(other.run).toHaveBeenCalledTimes(2);
    finish();
    await f.worker.ready;
  });

  it("aborts a pull on shutdown and leaves no timer", async () => {
    const f = fixture(null);
    const seen: { signal: AbortSignal | null } = { signal: null };
    f.service.runDue.mockImplementationOnce((signal: AbortSignal) => new Promise<void>((resolve) => {
      seen.signal = signal;
      signal.addEventListener("abort", () => resolve(), { once: true });
    }));
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.signal).not.toBeNull();
    await f.coordinator.stop();
    expect(seen.signal?.aborted).toBe(true);
    expect(f.service.nextDeadline).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rebuilds the deadline from stored state after a restart", async () => {
    const first = fixture(ISTANBUL_SEVEN);
    await first.worker.ready;
    await first.coordinator.stop();
    const restarted = fixture(ISTANBUL_SEVEN);
    await restarted.worker.ready;
    expect(restarted.coordinator.nextWakeAt()).toBe(ISTANBUL_SEVEN);
    expect(restarted.service.runDue).toHaveBeenCalledTimes(1);
  });
});
