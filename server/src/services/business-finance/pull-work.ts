/**
 * Fork (finance): the coordinator wiring of the daily server pull (doc/business-finance.md §8.3).
 *
 * One queue (`business-finance-pulls`) on the shared delivery-work coordinator. The deadline comes from the
 * rows (`businessFinancePullService.nextDeadline`); producers (connect, test re-arm, activate, pull now,
 * pull time, time zone, enable/disable, company status) notify the queue before their write. Generation
 * counters keep a producer's commit until a pass completes, so a wake that lands during idle drain or a
 * failed pass is never lost. `hasPending` never queries: with no eligible source there is no timer and no
 * SQL, and between two daily pulls there is one timer and no SQL.
 */
import type { createDeliveryWorkCoordinator } from "../delivery-work-coordinator.js";
import { DELIVERY_QUEUES } from "../delivery-work-notifications.js";

/** Infrastructure failure (the database threw in a pass) and drain fallback. */
export const BUSINESS_PULL_RETRY_MS = 60_000;
/** An overdue deadline runs again after this, never in a tight loop. */
export const BUSINESS_PULL_OVERDUE_CLAMP_MS = 5_000;

export function registerBusinessFinancePullWork(
  coordinator: Pick<ReturnType<typeof createDeliveryWorkCoordinator>, "register">,
  service: { runDue(signal: AbortSignal): Promise<void>; nextDeadline(): Promise<number | null> },
) {
  let requested = 0;
  let completed = -1;
  let nextDeadline: number | null = null;
  return coordinator.register(DELIVERY_QUEUES.businessFinancePulls, {
    retryMs: BUSINESS_PULL_RETRY_MS,
    pausePassiveMaintenance: true,
    // A producer commit is retained until a pass completes.
    onSettled: () => { requested++; },
    async run(signal) {
      const generation = requested;
      await service.runDue(signal);
      if (signal.aborted) return;
      // Throws → the coordinator retries at retryMs (expired leases are reclaimed then).
      const at = await service.nextDeadline();
      if (at !== null && !Number.isFinite(at)) throw new Error("Invalid finance pull deadline");
      nextDeadline = at === null ? null : at <= Date.now() ? Date.now() + BUSINESS_PULL_OVERDUE_CLAMP_MS : at;
      completed = generation;
    },
    // Never SQL here: a passive check must not bring back recurring queries while `run` is paused.
    hasPending: async () => false,
    nextRunAt: () => (completed !== requested ? Date.now() + BUSINESS_PULL_OVERDUE_CLAMP_MS : nextDeadline),
  });
}
