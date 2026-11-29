// Fork: a failed setup step backs off instead of running again every 60 s for
// as long as it fails (`domain/policy.ts`, `adapters/postgres.ts`).
import { randomUUID } from "node:crypto";
import { agents, companies, createDb, type Db } from "@paperclipai/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAgentLifecycle, createAgentLifecycleEffects } from "../../../services/agent-lifecycle.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../../../__tests__/helpers/embedded-postgres.js";
import { createLifecycleStore } from "../adapters/postgres.js";
import { LIFECYCLE_RETRY, lifecycleFailureBacksOff, lifecycleRetryDelayMs } from "../domain/policy.js";

const MINUTE = 60_000;

describe("lifecycle retry delays", () => {
  it("doubles from one minute and stops at six hours", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(lifecycleRetryDelayMs))
      .toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256].map((minutes) => minutes * MINUTE));
    expect(lifecycleRetryDelayMs(10)).toBe(6 * 60 * MINUTE);
    expect(lifecycleRetryDelayMs(500)).toBe(LIFECYCLE_RETRY.failureMaxMs);
  });

  it("treats a missing or broken count as the first failure", () => {
    expect(lifecycleRetryDelayMs(0)).toBe(MINUTE);
    expect(lifecycleRetryDelayMs(-3)).toBe(MINUTE);
    expect(lifecycleRetryDelayMs(Number.NaN)).toBe(MINUTE);
    expect(lifecycleRetryDelayMs(2.9)).toBe(2 * MINUTE);
  });

  it("backs off setup steps only", () => {
    expect((["preparing", "verifying", "resuming"] as const).every(lifecycleFailureBacksOff)).toBe(true);
    expect((["pausing", "terminating", "cleaning_up", "ready", "paused"] as const).some(lifecycleFailureBacksOff)).toBe(false);
  });

  it("makes at most a few dozen attempts in the 17 days a 60 s retry made 24,000", () => {
    let elapsed = 0;
    let attempts = 0;
    while (elapsed < 17 * 24 * 60 * MINUTE) {
      attempts += 1;
      elapsed += lifecycleRetryDelayMs(attempts);
    }
    expect(attempts).toBeLessThan(80);
  });
});

const support = await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("lifecycle retry back-off (database)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  let companyId: string;
  const store = () => createLifecycleStore(db, createAgentLifecycleEffects());
  const ERROR = "Execution configuration check failed. Authentication failed. Check the agent's AI connection or sign in to its execution tool, then retry.";

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-lifecycle-backoff-");
    db = createDb(database.connectionString);
  }, 90_000);
  afterAll(async () => { await database?.cleanup(); });
  beforeEach(async () => {
    companyId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Back-off test", issuePrefix: `B${companyId.slice(0, 7)}` });
  });

  async function agentIn(state: "verifying" | "preparing" | "resuming" | "pausing") {
    const [row] = await db.insert(agents).values({
      companyId, name: `Agent ${randomUUID().slice(0, 8)}`, adapterType: "process", status: "paused",
      lifecycleState: state, lifecycleRequiredPluginIds: [],
      lifecycleOperation: { id: randomUUID(), hostComplete: false, completedPluginIds: [], attempts: 0 },
    }).returning();
    return row!;
  }
  const current = async (id: string) => (await db.select().from(agents).where(eq(agents.id, id)))[0]!;
  const retryAt = (row: typeof agents.$inferSelect) => Date.parse(row.lifecycleOperation!.retryAt!);

  /** One failed attempt at `now`: claim, then defer with an error. Returns the row after it. */
  async function failAt(id: string, now: Date) {
    const owner = randomUUID();
    const claimed = await store().claim(id, owner, now);
    expect(claimed, `attempt at ${now.toISOString()} was not due`).not.toBeNull();
    expect(await store().defer(claimed!, owner, ERROR, now)).toBe(true);
    return current(id);
  }

  it("waits 1, 2, 4 … minutes after failed checks, up to 6 hours, and is not due earlier", async () => {
    const agent = await agentIn("verifying");
    let now = new Date("2026-11-28T10:00:00.000Z");
    const delays: number[] = [];
    for (let attempt = 1; attempt <= 11; attempt += 1) {
      const row = await failAt(agent.id, now);
      expect(row.lifecycleOperation!.failures).toBe(attempt);
      expect(row.lifecycleError).toBe(ERROR);
      expect(row.lifecycleOperation!.leaseOwner).toBeUndefined();
      const delay = retryAt(row) - now.getTime();
      delays.push(delay / MINUTE);
      // One second before the retry time nothing is due.
      expect(await store().pending(10, new Date(retryAt(row) - 1_000))).not.toContain(agent.id);
      expect(await store().claim(agent.id, randomUUID(), new Date(retryAt(row) - 1_000))).toBeNull();
      expect(await store().pending(10, new Date(retryAt(row)))).toContain(agent.id);
      now = new Date(retryAt(row));
    }
    expect(delays).toEqual([1, 2, 4, 8, 16, 32, 64, 128, 256, 360, 360]);
  });

  it("keeps the 2 s retry for a step that only waits, and does not count it as a failure", async () => {
    const agent = await agentIn("verifying");
    const first = await failAt(agent.id, new Date("2026-11-28T10:00:00.000Z"));
    const now = new Date(retryAt(first));
    const owner = randomUUID();
    const claimed = await store().claim(agent.id, owner, now);
    expect(await store().defer(claimed!, owner, null, now)).toBe(true);

    const row = await current(agent.id);
    expect(retryAt(row) - now.getTime()).toBe(LIFECYCLE_RETRY.pendingMs);
    expect(row.lifecycleOperation!.failures).toBe(1);
    expect(row.lifecycleError).toBeNull();
  });

  it.each(["preparing", "resuming"] as const)("backs off a failed %s step too", async (state) => {
    const agent = await agentIn(state);
    const first = await failAt(agent.id, new Date("2026-11-28T10:00:00.000Z"));
    const second = await failAt(agent.id, new Date(retryAt(first)));
    expect(second.lifecycleOperation!.failures).toBe(2);
    expect(retryAt(second) - retryAt(first)).toBe(2 * MINUTE);
  });

  it("keeps the 60 s retry for a failed stop step", async () => {
    const agent = await agentIn("pausing");
    let now = new Date("2026-11-28T10:00:00.000Z");
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const row = await failAt(agent.id, now);
      expect(retryAt(row) - now.getTime()).toBe(MINUTE);
      expect(row.lifecycleOperation!.failures).toBeUndefined();
      now = new Date(retryAt(row));
    }
  });

  it("starts again from one minute after a manual retry", async () => {
    const agent = await agentIn("verifying");
    let now = new Date("2026-11-28T10:00:00.000Z");
    for (let attempt = 0; attempt < 5; attempt += 1) now = new Date(retryAt(await failAt(agent.id, now)));
    expect((await current(agent.id)).lifecycleOperation!.failures).toBe(5);

    await store().change(agent.id, "retry");

    const afterRetry = await current(agent.id);
    expect(afterRetry.lifecycleOperation!.failures).toBeUndefined();
    expect(afterRetry.lifecycleOperation!.retryAt).toBeUndefined();
    expect(afterRetry.lifecycleError).toBeNull();
    // Due at once, and the next failure waits one minute again.
    const next = await failAt(agent.id, new Date("2026-11-28T10:00:01.000Z"));
    expect(next.lifecycleOperation!.failures).toBe(1);
    expect(retryAt(next) - Date.parse("2026-11-28T10:00:01.000Z")).toBe(MINUTE);
  });

  it("starts again after a configuration change", async () => {
    const agent = await agentIn("verifying");
    let now = new Date("2026-11-28T10:00:00.000Z");
    for (let attempt = 0; attempt < 4; attempt += 1) now = new Date(retryAt(await failAt(agent.id, now)));

    await createAgentLifecycle(db).updateConfiguration(agent.id, { runtimeConfig: { heartbeat: { intervalSec: 42 } } });

    const row = await current(agent.id);
    expect(row.lifecycleState).toBe("verifying");
    expect(row.lifecycleOperation!.failures).toBeUndefined();
    expect(row.lifecycleOperation!.retryAt).toBeUndefined();
    expect(row.lifecycleError).toBeNull();
  });
});
