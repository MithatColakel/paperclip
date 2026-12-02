import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  agents,
  aiAccountAgentBindings,
  aiAccountCompanyOrder,
  aiAccounts,
  authUsers,
  companies,
  companyMemberships,
  createDb,
  environments,
  heartbeatRuns,
} from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { AI_ACCOUNT_AUTO_ORDER_ACTOR_ID, accountNeedsProbe, createAiAccountAutoOrder } from "../services/ai-account-auto-order.js";
import { applyUsageCap, usageCapUntil, USAGE_CAP_UNTIMED_WINDOW_MS } from "../services/ai-account-usage-cap.js";
import { aiAccountPoolService, type PoolActor, type PoolContext } from "../services/ai-account-pool.js";

const NOW = new Date("2026-12-03T00:00:00.000Z");
const inHours = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

describe("usage cap (owner decision 2026-12-02)", () => {
  const quota = (...windows: Array<{ id: string; usedPercent: number | null; resetsAt: string | null; status?: string | null }>) => ({
    status: "allowed",
    usingOverage: false,
    windows: windows.map((window) => ({ status: null, ...window })),
  });

  it("holds an account back only at or above its cap, until the window resets", () => {
    const reset = inHours(30).toISOString();
    expect(usageCapUntil({ capPercent: null, quota: quota({ id: "seven_day", usedPercent: 99, resetsAt: reset }), observedAt: NOW, now: NOW })).toBeNull();
    expect(usageCapUntil({ capPercent: 100, quota: quota({ id: "seven_day", usedPercent: 99, resetsAt: reset }), observedAt: NOW, now: NOW })).toBeNull();
    expect(usageCapUntil({ capPercent: 90, quota: null, observedAt: NOW, now: NOW })).toBeNull();
    expect(usageCapUntil({ capPercent: 90, quota: quota({ id: "seven_day", usedPercent: 89.9, resetsAt: reset }), observedAt: NOW, now: NOW })).toBeNull();
    expect(usageCapUntil({ capPercent: 90, quota: quota({ id: "seven_day", usedPercent: 90, resetsAt: reset }), observedAt: NOW, now: NOW })?.toISOString()).toBe(reset);
    // A window whose reset has passed counts as reset.
    expect(usageCapUntil({ capPercent: 90, quota: quota({ id: "seven_day", usedPercent: 95, resetsAt: inHours(-1).toISOString() }), observedAt: NOW, now: NOW })).toBeNull();
  });

  it("takes the latest reset among full windows, counts a rejected window as full and an untimed one for an hour", () => {
    const fiveHour = inHours(2).toISOString();
    const week = inHours(50).toISOString();
    expect(usageCapUntil({
      capPercent: 90,
      quota: quota({ id: "five_hour", usedPercent: 93, resetsAt: fiveHour }, { id: "seven_day", usedPercent: 91, resetsAt: week }),
      observedAt: NOW,
      now: NOW,
    })?.toISOString()).toBe(week);
    expect(usageCapUntil({
      capPercent: 90,
      quota: quota({ id: "five_hour", usedPercent: null, resetsAt: fiveHour, status: "rejected" }),
      observedAt: NOW,
      now: NOW,
    })?.toISOString()).toBe(fiveHour);
    expect(usageCapUntil({
      capPercent: 90,
      quota: quota({ id: "seven_day", usedPercent: 92, resetsAt: null }),
      observedAt: NOW,
      now: NOW,
    })?.getTime()).toBe(NOW.getTime() + USAGE_CAP_UNTIMED_WINDOW_MS);
  });

  it("applies the probe rule only after an estimated or repeated limit", () => {
    expect(accountNeedsProbe({ exhaustedUntil: inHours(-1), limitSource: "provider", limitStrikes: 0 })).toBe(false);
    expect(accountNeedsProbe({ exhaustedUntil: inHours(-1), limitSource: "provider", limitStrikes: 1 })).toBe(true);
    expect(accountNeedsProbe({ exhaustedUntil: inHours(-1), limitSource: "estimated", limitStrikes: 0 })).toBe(true);
    expect(accountNeedsProbe({ exhaustedUntil: null, limitSource: null, limitStrikes: 0 })).toBe(false);
  });
});

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres automatic account order tests: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

describeEmbeddedPostgres("automatic account order (database)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  let localEnvironment: typeof environments.$inferSelect;
  let clockNow = NOW;

  beforeAll(async () => {
    vi.stubEnv("PAPERCLIP_SECRETS_MASTER_KEY", "a".repeat(64));
    database = await startEmbeddedPostgresTestDatabase("paperclip-ai-account-auto-order-");
    db = createDb(database.connectionString);
  }, 120_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    await database?.cleanup();
  });

  beforeEach(async () => {
    clockNow = NOW;
    await db.execute(sql`truncate table companies, plugins, ai_account_hosts, ai_accounts, environments, "user" cascade`);
    [localEnvironment] = await db.insert(environments).values({ name: "Local", driver: "local" }).returning();
  });

  const tag = () => randomUUID().slice(0, 8);
  const autoOrder = () => createAiAccountAutoOrder(db, { now: () => clockNow, deploymentMode: "authenticated" });
  const pool = () => aiAccountPoolService(db, { deploymentMode: "authenticated", now: () => clockNow });

  async function company() {
    const id = randomUUID();
    await db.insert(companies).values({ id, name: `Company ${tag()}`, issuePrefix: `C${id.replaceAll("-", "").slice(0, 7).toUpperCase()}` });
    return id;
  }

  async function user(id: string, companyId: string, membershipRole = "operator") {
    await db.insert(authUsers).values({ id, name: `User ${id}`, email: `${id}@example.com`, emailVerified: true, createdAt: NOW, updatedAt: NOW })
      .onConflictDoNothing();
    await db.insert(companyMemberships).values({ companyId, principalId: id, principalType: "user", status: "active", membershipRole });
    return id;
  }

  async function agent(companyId: string) {
    const [row] = await db.insert(agents).values({
      companyId,
      name: `Agent ${tag()}`,
      adapterType: "claude_local",
      defaultEnvironmentId: localEnvironment.id,
    }).returning();
    return row!;
  }

  async function account(ownerUserId: string, overrides: Partial<typeof aiAccounts.$inferInsert> = {}) {
    const [row] = await db.insert(aiAccounts).values({
      credentialType: "subscription",
      label: `Account ${tag()}`,
      ownerUserId,
      createdByUserId: ownerUserId,
      credentialMaterial: { scheme: "local_encrypted_v1", ciphertext: tag() },
      credentialFingerprint: randomUUID(),
      ...overrides,
    }).returning();
    return row!;
  }

  async function bind(agentRow: { id: string; companyId: string }, accountId: string, autoOrderOn = true) {
    await db.insert(aiAccountAgentBindings).values({
      agentId: agentRow.id,
      companyId: agentRow.companyId,
      mode: "pool_account",
      accountId,
      autoOrder: autoOrderOn,
    });
  }

  async function order(companyId: string, accountIds: string[]) {
    await db.delete(aiAccountCompanyOrder).where(eq(aiAccountCompanyOrder.companyId, companyId));
    await db.insert(aiAccountCompanyOrder).values(accountIds.map((accountId, position) => ({ companyId, accountId, position })));
  }

  async function boundTo(agentId: string) {
    const [row] = await db.select({ accountId: aiAccountAgentBindings.accountId, autoOrder: aiAccountAgentBindings.autoOrder })
      .from(aiAccountAgentBindings).where(eq(aiAccountAgentBindings.agentId, agentId));
    return row ?? null;
  }

  function admin(userId: string, companyId: string): PoolActor {
    return {
      type: "board",
      source: "session",
      userId,
      companyIds: [companyId],
      memberships: [{ companyId, membershipRole: "owner", status: "active" }],
      isInstanceAdmin: false,
    };
  }

  function ctx(actor: PoolActor): PoolContext {
    return { actor, audit: { actorType: "user", actorId: actor.userId ?? "board" } };
  }

  /** The owner's setup: Server token (no cap) first, then Salih (90 %), then Kerem (90 %). */
  async function threeAccounts() {
    const companyId = await company();
    const owner = await user("owner", companyId, "owner");
    const server = await account(owner, { label: "S (server token)" });
    const second = await account(owner, { label: "C (second)", usageCapPercent: 90 });
    const third = await account(owner, { label: "K (third)", usageCapPercent: 90 });
    await order(companyId, [server.id, second.id, third.id]);
    return { companyId, owner, server, second, third };
  }

  describe("usage cap on the account row", () => {
    it("sets a cap limit from the stored reading, logs it once, follows the reading and ends it under the cap", async () => {
      const { companyId, second } = await threeAccounts();
      const reset = inHours(40);
      await db.update(aiAccounts).set({
        providerQuota: { status: "allowed_warning", usingOverage: false, windows: [{ id: "seven_day", usedPercent: 91, resetsAt: reset.toISOString(), status: null }] },
        providerQuotaObservedAt: NOW,
      }).where(eq(aiAccounts.id, second.id));

      const first = await applyUsageCap(db, second.id, NOW);
      expect(first).toMatchObject({ capped: true, changed: true });
      let [row] = await db.select().from(aiAccounts).where(eq(aiAccounts.id, second.id));
      expect(row!.limitReason).toBe("usage_cap");
      expect(row!.limitSource).toBe("provider");
      expect(row!.limitStrikes).toBe(0);
      expect(row!.exhaustedUntil?.toISOString()).toBe(reset.toISOString());

      // The same reading again changes nothing and logs nothing new.
      expect(await applyUsageCap(db, second.id, NOW)).toMatchObject({ capped: true, changed: false });
      const entries = await db.select().from(activityLog).where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, "ai_account.usage_cap_reached")));
      expect(entries).toHaveLength(1);
      expect(entries[0]!.actorId).toBe(AI_ACCOUNT_AUTO_ORDER_ACTOR_ID);

      // A raised cap ends it.
      await db.update(aiAccounts).set({ usageCapPercent: 95 }).where(eq(aiAccounts.id, second.id));
      expect(await applyUsageCap(db, second.id, NOW)).toMatchObject({ capped: false, changed: true });
      [row] = await db.select().from(aiAccounts).where(eq(aiAccounts.id, second.id));
      expect(row!.exhaustedUntil).toBeNull();
      expect(row!.limitReason).toBeNull();
    });

    it("never shortens a longer provider limit", async () => {
      const { second } = await threeAccounts();
      const providerUntil = inHours(100);
      await db.update(aiAccounts).set({
        exhaustedUntil: providerUntil,
        limitReason: "provider_quota",
        limitSource: "provider",
        limitStrikes: 1,
        providerQuota: { status: "rejected", usingOverage: false, windows: [{ id: "five_hour", usedPercent: 95, resetsAt: inHours(3).toISOString(), status: null }] },
        providerQuotaObservedAt: NOW,
      }).where(eq(aiAccounts.id, second.id));
      expect(await applyUsageCap(db, second.id, NOW)).toMatchObject({ capped: true, changed: false });
      const [row] = await db.select().from(aiAccounts).where(eq(aiAccounts.id, second.id));
      expect(row!.limitReason).toBe("provider_quota");
      expect(row!.exhaustedUntil?.toISOString()).toBe(providerUntil.toISOString());
    });
  });

  describe("moving automatic agents", () => {
    it("moves automatic agents off a limited account to the next one, and back once the limit has passed", async () => {
      const { companyId, server, second } = await threeAccounts();
      const auto1 = await agent(companyId);
      const auto2 = await agent(companyId);
      const fixed = await agent(companyId);
      await bind(auto1, server.id);
      await bind(auto2, server.id);
      await bind(fixed, server.id, false);
      await db.update(aiAccounts).set({ exhaustedUntil: inHours(30), limitReason: "provider_quota", limitSource: "provider" }).where(eq(aiAccounts.id, server.id));

      const moved = await autoOrder().rebalance({ reason: "limit" });
      expect(moved.moves.map((move) => [move.agentId, move.fromAccountId, move.toAccountId]).sort()).toEqual(
        [[auto1.id, server.id, second.id], [auto2.id, server.id, second.id]].sort(),
      );
      expect((await boundTo(auto1.id))?.accountId).toBe(second.id);
      // A fixed binding never moves.
      expect((await boundTo(fixed.id))?.accountId).toBe(server.id);
      const entries = await db.select().from(activityLog).where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, "ai_account.binding_updated")));
      expect(entries).toHaveLength(2);
      expect(entries.every((entry) => entry.actorId === AI_ACCOUNT_AUTO_ORDER_ACTOR_ID)).toBe(true);

      // A provider reset with no strike left: the first account serves again.
      clockNow = inHours(31);
      const back = await autoOrder().rebalance({ reason: "check" });
      expect(back.moves).toHaveLength(2);
      expect((await boundTo(auto1.id))?.accountId).toBe(server.id);
      expect((await boundTo(auto2.id))?.accountId).toBe(server.id);
      // Nothing left to do.
      expect((await autoOrder().rebalance({ reason: "check" })).moves).toHaveLength(0);
    });

    it("skips an account at its usage cap and waits in place when every account is full", async () => {
      const { companyId, server, second, third } = await threeAccounts();
      const auto = await agent(companyId);
      await bind(auto, second.id);
      await db.update(aiAccounts).set({ exhaustedUntil: inHours(30), limitReason: "provider_quota", limitSource: "provider" }).where(eq(aiAccounts.id, server.id));
      await db.update(aiAccounts).set({ exhaustedUntil: inHours(20), limitReason: "usage_cap", limitSource: "provider" }).where(eq(aiAccounts.id, second.id));

      await autoOrder().rebalance({ reason: "usage_cap" });
      expect((await boundTo(auto.id))?.accountId).toBe(third.id);

      await db.update(aiAccounts).set({ exhaustedUntil: inHours(10), limitReason: "usage_cap", limitSource: "provider" }).where(eq(aiAccounts.id, third.id));
      const none = await autoOrder().rebalance({ reason: "usage_cap" });
      expect(none.moves).toHaveLength(0);
      expect((await boundTo(auto.id))?.accountId).toBe(third.id);
    });

    it("sends one agent with work to test an account whose repeated limit passed, and keeps the rest on the next account", async () => {
      const { companyId, server, second } = await threeAccounts();
      const early = await agent(companyId);
      const late = await agent(companyId);
      const idle = await agent(companyId);
      for (const row of [early, late, idle]) await bind(row, second.id);
      await db.update(aiAccounts).set({ exhaustedUntil: inHours(-1), limitReason: "provider_quota", limitSource: "provider", limitStrikes: 1 })
        .where(eq(aiAccounts.id, server.id));
      await db.insert(heartbeatRuns).values([
        { companyId, agentId: late.id, status: "scheduled_retry", createdAt: inHours(-1) },
        { companyId, agentId: early.id, status: "queued", createdAt: inHours(-3) },
      ]);

      const result = await autoOrder().rebalance({ reason: "check" });
      expect(result.moves).toEqual([expect.objectContaining({ agentId: early.id, toAccountId: server.id, role: "probe" })]);
      expect((await boundTo(late.id))?.accountId).toBe(second.id);
      expect((await boundTo(idle.id))?.accountId).toBe(second.id);
      // The probe agent stays put on the next check; nobody else follows before the probe is served.
      expect((await autoOrder().rebalance({ reason: "check" })).moves).toHaveLength(0);

      // A served probe clears the strike: everyone goes back to the first account.
      await db.update(aiAccounts).set({ exhaustedUntil: null, limitStrikes: 0, limitSource: null }).where(eq(aiAccounts.id, server.id));
      const after = await autoOrder().rebalance({ accountIds: [server.id], reason: "limit_cleared" });
      expect(after.moves.map((move) => move.agentId).sort()).toEqual([late.id, idle.id].sort());
    });

    it("moves an automatic agent whose account left the order onto the order", async () => {
      const { companyId, owner, third } = await threeAccounts();
      const outside = await account(owner, { label: "Outside" });
      const auto = await agent(companyId);
      await bind(auto, outside.id);
      for (const row of await db.select().from(aiAccountCompanyOrder).where(eq(aiAccountCompanyOrder.companyId, companyId))) {
        if (row.accountId !== third.id) {
          await db.update(aiAccounts).set({ exhaustedUntil: inHours(5), limitReason: "provider_quota", limitSource: "provider" }).where(eq(aiAccounts.id, row.accountId));
        }
      }
      await db.update(aiAccounts).set({ exhaustedUntil: inHours(5), limitReason: "usage_cap", limitSource: "provider" }).where(eq(aiAccounts.id, third.id));
      // Nothing in the order can serve, yet the agent leaves the account outside it.
      await autoOrder().rebalance({ reason: "order_changed" });
      const [first] = await db.select().from(aiAccountCompanyOrder)
        .where(and(eq(aiAccountCompanyOrder.companyId, companyId), eq(aiAccountCompanyOrder.position, 0)));
      expect((await boundTo(auto.id))?.accountId).toBe(first!.accountId);
    });
  });

  describe("pool service", () => {
    it("puts an agent on the automatic order only for company admins and only with an order", async () => {
      const { companyId, owner, server } = await threeAccounts();
      const operator = await user("operator", companyId, "operator");
      const row = await agent(companyId);
      const svc = pool();
      await expect(svc.setBinding(ctx({ ...admin(operator, companyId), memberships: [{ companyId, membershipRole: "operator", status: "active" }] }), row.id, { mode: "auto" }))
        .rejects.toMatchObject({ status: 403 });

      const result = await svc.setBinding(ctx(admin(owner, companyId)), row.id, { mode: "auto" });
      expect(result.autoOrder).toBe(true);
      expect(result.mode).toBe("pool_account");
      expect(result.account?.id).toBe(server.id);
      expect(await boundTo(row.id)).toEqual({ accountId: server.id, autoOrder: true });

      // A fixed account turns the automatic order off again.
      await svc.setBinding(ctx(admin(owner, companyId)), row.id, { mode: "pool_account", accountId: server.id });
      expect((await boundTo(row.id))?.autoOrder).toBe(false);

      const bare = await company();
      const bareOwner = await user("bare-owner", bare, "owner");
      const bareAgent = await agent(bare);
      await account(bareOwner);
      await expect(pool().setBinding(ctx(admin(bareOwner, bare)), bareAgent.id, { mode: "auto" }))
        .rejects.toMatchObject({ status: 422 });
    });

    it("sets the order for company admins, refuses an account from elsewhere, and keeps an order agents still follow", async () => {
      const { companyId, owner, server, second, third } = await threeAccounts();
      const svc = pool();
      const updated = await svc.setCompanyOrder(ctx(admin(owner, companyId)), companyId, { accountIds: [second.id, server.id] });
      expect(updated.accountIds).toEqual([second.id, server.id]);
      expect(updated.canChange).toBe(true);
      const options = await svc.listForCompany(ctx(admin(owner, companyId)), companyId);
      expect(options.accounts.find((option) => option.id === second.id)?.autoOrderPosition).toBe(0);
      expect(options.accounts.find((option) => option.id === third.id)?.autoOrderPosition).toBeNull();
      expect(options.accounts.find((option) => option.id === second.id)?.usageCapPercent).toBe(90);

      const elsewhere = await company();
      const stranger = await user("stranger", elsewhere, "owner");
      const foreign = await account(stranger);
      await expect(svc.setCompanyOrder(ctx(admin(owner, companyId)), companyId, { accountIds: [foreign.id] }))
        .rejects.toMatchObject({ status: 422 });

      const operator = await user("operator-2", companyId, "operator");
      await expect(svc.setCompanyOrder(ctx({ ...admin(operator, companyId), memberships: [{ companyId, membershipRole: "operator", status: "active" }] }), companyId, { accountIds: [] }))
        .rejects.toMatchObject({ status: 403 });

      const auto = await agent(companyId);
      await bind(auto, second.id);
      await expect(svc.setCompanyOrder(ctx(admin(owner, companyId)), companyId, { accountIds: [] }))
        .rejects.toMatchObject({ status: 409 });
      const audit = await db.select().from(activityLog).where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, "ai_account.auto_order_updated")));
      expect(audit).toHaveLength(1);
    });

    it("lets the owner set a usage cap, stores 100 as no cap, and applies it to the stored reading at once", async () => {
      const { companyId, owner, server } = await threeAccounts();
      await db.update(aiAccounts).set({
        providerQuota: { status: "allowed", usingOverage: false, windows: [{ id: "seven_day", usedPercent: 85, resetsAt: inHours(50).toISOString(), status: null }] },
        providerQuotaObservedAt: NOW,
      }).where(eq(aiAccounts.id, server.id));
      const svc = pool();
      const capped = await svc.update(ctx(admin(owner, companyId)), server.id, { usageCapPercent: 80 });
      expect(capped.usageCapPercent).toBe(80);
      expect(capped.limitReason).toBe("usage_cap");
      expect(capped.state).toBe("limited");
      const lifted = await svc.update(ctx(admin(owner, companyId)), server.id, { usageCapPercent: 100 });
      expect(lifted.usageCapPercent).toBeNull();
      expect(lifted.state).toBe("active");
    });
  });
});
