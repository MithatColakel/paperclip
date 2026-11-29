import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  activityLog,
  businessDataSources,
  businessFinanceSettings,
  businessLedgerEntries,
  companies,
  companySecretBindings,
  companySecrets,
  createDb,
  projects,
  secretAccessEvents,
  type Db,
} from "@paperclipai/db";
import { addDays, dayDiff, type NormalizedBusinessBatch } from "@paperclipai/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import {
  BUSINESS_PULL_PENDING_SQL,
  businessFinancePullService,
  businessPullEligible,
  type BusinessFinancePullServiceOptions,
} from "../services/business-finance/pull-service.js";
import {
  BusinessPullError,
  businessPullFailure,
  nextDailyPullAt,
  type BusinessPullProvider,
  type BusinessPullWindowInput,
} from "../services/business-finance/pull-schedule.js";
import { ADAPTY_REQUESTS_PER_WINDOW, adaptyPullProvider, createAdaptyRequestSpacer, pullAdaptyWindow } from "../services/business-finance/providers/adapty.js";
import { syntheticAdaptyFetcher } from "./fixtures/business-finance/adapty-synthetic.js";
import {
  BUSINESS_SOURCE_SECRET_CONFIG_PATH,
  businessSourceSecretTarget,
  resolveBusinessSourceKey,
} from "../services/business-finance/source-credentials.js";
import { secretService } from "../services/secrets.js";
import { readIdleSleepSafety } from "../services/idle-sleep-safety.js";
import { companyService } from "../services/companies.js";
import { createDeliveryWorkCoordinator } from "../services/delivery-work-coordinator.js";
import { registerBusinessFinancePullWork } from "../services/business-finance/pull-work.js";
import { buildSourceView } from "../services/business-finance/source-views.js";

// Synthetic data only: "Ornek sirket", "Ornek uygulama A", a made-up key value; no test calls Adapty.
const START = new Date("2026-11-28T05:00:00.000Z"); // 08:00 in Istanbul: yesterday is 2026-11-27
const MINUTE = 60_000;
const support = await getEmbeddedPostgresTestSupport();

describe.skipIf(!support.supported)("finance pull service (doc/business-finance.md §8.2–§8.5)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  let clock = START;
  let prefix = 0;
  const previousKeyFile = process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
  const secretsDir = path.join(os.tmpdir(), `paperclip-business-finance-pull-${randomUUID()}`);

  beforeAll(async () => {
    mkdirSync(secretsDir, { recursive: true });
    process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = path.join(secretsDir, "master.key");
    database = await startEmbeddedPostgresTestDatabase("paperclip-business-finance-pull");
    db = createDb(database.connectionString);
  }, 60_000);
  afterEach(async () => {
    clock = START;
    await db.execute(sql`truncate table companies restart identity cascade`);
  });
  afterAll(async () => {
    await db?.$client.end();
    await database?.cleanup();
    if (previousKeyFile === undefined) delete process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE;
    else process.env.PAPERCLIP_SECRETS_MASTER_KEY_FILE = previousKeyFile;
    rmSync(secretsDir, { recursive: true, force: true });
  });

  const signal = () => new AbortController().signal;
  const later = (minutes: number) => new Date(clock.getTime() + minutes * MINUTE);

  async function company(options: { status?: string; enabled?: boolean; settings?: boolean; timeZone?: string } = {}) {
    prefix += 1;
    const [row] = await db.insert(companies).values({
      name: `Ornek sirket ${prefix}`,
      issuePrefix: `ORN${String.fromCharCode(64 + prefix)}`,
      ...(options.status ? { status: options.status } : {}),
    }).returning();
    const [product] = await db.insert(projects).values({ companyId: row!.id, name: "Ornek uygulama A" }).returning();
    if (options.settings !== false) {
      await db.insert(businessFinanceSettings).values({
        companyId: row!.id,
        enabledAt: options.enabled === false ? null : clock,
        enabledByUserId: "synthetic-owner",
        ...(options.timeZone ? { timeZone: options.timeZone } : {}),
      });
    }
    return { company: row!, product: product! };
  }

  async function adaptySource(companyId: string, projectId: string, values: Partial<typeof businessDataSources.$inferInsert> = {}) {
    const [source] = await db.insert(businessDataSources).values({
      companyId,
      key: `adapty-${randomUUID().slice(0, 8)}`,
      name: "Adapty · Ornek uygulama A",
      mode: "server_pull",
      service: "adapty",
      projectId,
      connectionStatus: "connected",
      connectedAt: clock,
      nextPullAt: clock,
      ...values,
    }).returning();
    return source!;
  }

  /** One Adapty source per product (a unique index allows one open source per service and product). */
  async function product(companyId: string) {
    const [row] = await db.insert(projects).values({ companyId, name: `Ornek uygulama ${randomUUID().slice(0, 4)}` }).returning();
    return row!.id;
  }

  async function seed(options: Parameters<typeof company>[0] = {}) {
    const created = await company(options);
    return { ...created, source: await adaptySource(created.company.id, created.product.id) };
  }

  const sourceRow = async (id: string) => (await db.select().from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!;
  const ledgerCount = async (sourceId: string) =>
    (await db.select({ id: businessLedgerEntries.id }).from(businessLedgerEntries).where(eq(businessLedgerEntries.sourceId, sourceId))).length;
  const actions = async (entityId: string) =>
    (await db.select().from(activityLog).where(eq(activityLog.entityId, entityId)).orderBy(asc(activityLog.createdAt)));

  function batchFor(input: BusinessPullWindowInput): NormalizedBusinessBatch {
    const ledger: NormalizedBusinessBatch["ledger"] = [];
    for (let day = input.window.from; day <= input.window.to; day = addDays(day, 1)) {
      ledger.push({ day, category: "customers_paid", amountCents: "10000.0000000", subscriptionKind: "renewal", acquisition: "organic" });
    }
    return { batchKey: input.batchKey, window: input.window, currency: "USD", providerTimeZone: null, ledger, measures: [], campaigns: [], cohorts: [] };
  }

  function fakeProvider(pullWindow: (input: BusinessPullWindowInput) => Promise<NormalizedBusinessBatch> | NormalizedBusinessBatch, cost = 11) {
    const calls: BusinessPullWindowInput[] = [];
    const provider: BusinessPullProvider = {
      maxWindowDays: () => 31,
      requestsForWindow: () => cost,
      createClaimState: () => ({}),
      pullWindow: async (input) => {
        calls.push(input);
        return pullWindow(input);
      },
    };
    return { provider, calls };
  }

  function service(provider: BusinessPullProvider, options: Partial<BusinessFinancePullServiceOptions> = {}) {
    return businessFinancePullService(db, {
      now: () => clock,
      resolveKey: async () => ({ ok: true, value: "synthetic-adapty-key" }),
      providers: { adapty: provider },
      ...options,
    });
  }

  it("selects the same rows with the eligibility predicate and its SQL twin", async () => {
    const active = await company();
    const paused = await company({ status: "paused" });
    const archived = await company({ status: "archived" });
    const disabled = await company({ enabled: false });
    const noSettings = await company({ settings: false });
    const due = await adaptySource(active.company.id, active.product.id);
    const future = await adaptySource(active.company.id, await product(active.company.id), { nextPullAt: later(60) });
    await adaptySource(active.company.id, await product(active.company.id), { nextPullAt: null });
    await adaptySource(active.company.id, await product(active.company.id), { archivedAt: clock });
    await db.insert(businessDataSources).values([
      { companyId: active.company.id, key: "apple-ads-ornek-a", name: "Apple Ads · Ornek uygulama A", mode: "device_push", service: "apple_ads", projectId: active.product.id, nextPullAt: clock },
      { companyId: active.company.id, key: "manual-expenses", name: "Giderler", mode: "manual", service: "manual_expenses", nextPullAt: clock },
    ]);
    const pausedSource = await adaptySource(paused.company.id, paused.product.id);
    await adaptySource(archived.company.id, archived.product.id);
    await adaptySource(disabled.company.id, disabled.product.id);
    await adaptySource(noSettings.company.id, noSettings.product.id);

    const viaPredicate = (await db
      .select({ id: businessDataSources.id })
      .from(businessDataSources)
      .innerJoin(companies, eq(companies.id, businessDataSources.companyId))
      .innerJoin(businessFinanceSettings, eq(businessFinanceSettings.companyId, businessDataSources.companyId))
      .where(businessPullEligible())).map((row) => row.id).sort();
    const viaSql = Array.from(
      await db.execute<{ id: string }>(sql.raw(BUSINESS_PULL_PENDING_SQL.replace("SELECT 1", "SELECT s.id"))),
      (row) => row.id,
    ).sort();
    expect(viaSql).toEqual(viaPredicate);
    expect(viaPredicate).toEqual([due.id, future.id, pausedSource.id].sort());
    expect(await service(fakeProvider(batchFor).provider).nextDeadline()).toBe(clock.getTime());
  });

  it("has no deadline while nothing is eligible and waits for a held lease", async () => {
    const s = service(fakeProvider(batchFor).provider);
    expect(await s.nextDeadline()).toBeNull();
    const { source, company: owner } = await seed();
    await db.update(businessDataSources).set({ nextPullAt: null }).where(eq(businessDataSources.id, source.id));
    expect(await s.nextDeadline()).toBeNull();
    await db.update(businessDataSources).set({ nextPullAt: clock, leaseToken: randomUUID(), leaseExpiresAt: later(10) })
      .where(eq(businessDataSources.id, source.id));
    expect(await s.nextDeadline()).toBe(later(10).getTime());
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, owner.id));
    expect(await s.nextDeadline()).toBeNull();
    await db.update(businessFinanceSettings).set({ enabledAt: clock }).where(eq(businessFinanceSettings.companyId, owner.id));
    await db.update(companies).set({ status: "archived" }).where(eq(companies.id, owner.id));
    expect(await s.nextDeadline()).toBeNull();
  });

  it("claims a due source once and reclaims it only after its lease expires", async () => {
    const { source } = await seed();
    const s = service(fakeProvider(batchFor).provider);
    const tokenA = randomUUID();
    const claimed = await s.claimNextDue(clock, tokenA);
    expect(claimed).toMatchObject({ id: source.id, leaseToken: tokenA });
    expect(claimed!.leaseExpiresAt?.toISOString()).toBe(later(10).toISOString());
    expect(claimed!.lastAttemptAt?.toISOString()).toBe(clock.toISOString());
    expect(await s.claimNextDue(clock, randomUUID())).toBeNull();
    expect(await s.claimNextDue(later(9), randomUUID())).toBeNull();
    const tokenB = randomUUID();
    expect(await s.claimNextDue(later(10), tokenB)).toMatchObject({ id: source.id, leaseToken: tokenB });
    await db.update(businessDataSources).set({ leaseToken: null, leaseExpiresAt: null, nextPullAt: later(60) })
      .where(eq(businessDataSources.id, source.id));
    expect(await s.claimNextDue(clock, randomUUID())).toBeNull();
  });

  it("writes a successful pull and schedules the next 07:00 in the finance time zone", async () => {
    const { source } = await seed();
    const fake = fakeProvider(batchFor);
    const s = service(fake.provider);
    await s.runDue(signal());
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({
      apiKey: "synthetic-adapty-key",
      timeZone: "Europe/Istanbul",
      window: { from: "2026-11-21", to: "2026-11-27" },
      batchKey: `pull:${source.id}:2026-11-21:2026-11-27:${clock.toISOString()}`,
    });
    const row = await sourceRow(source.id);
    expect(row).toMatchObject({
      failureCount: 0, statusCode: null, lastError: null, connectionStatus: "connected",
      leaseToken: null, leaseExpiresAt: null, lastDataDay: "2026-11-27",
    });
    expect(row.nextPullAt?.toISOString()).toBe("2026-11-29T04:00:00.000Z");
    expect(row.lastAttemptAt?.toISOString()).toBe(clock.toISOString());
    expect(await ledgerCount(source.id)).toBe(7);
    expect((await actions(source.id)).map((entry) => entry.action)).toEqual(["business_finance.source_pulled"]);
    expect(await s.nextDeadline()).toBe(Date.parse("2026-11-29T04:00:00.000Z"));
    // Nothing is due before tomorrow's deadline.
    clock = later(60);
    await s.runDue(signal());
    expect(fake.calls).toHaveLength(1);
  });

  it("backs off after transient failures and resets the count on success", async () => {
    const { source } = await seed();
    let failing = true;
    const fake = fakeProvider((input) => {
      if (failing) throw new BusinessPullError(businessPullFailure("provider_unavailable"));
      return batchFor(input);
    });
    const s = service(fake.provider);
    await s.runDue(signal());
    let row = await sourceRow(source.id);
    expect(row).toMatchObject({
      failureCount: 1, statusCode: "provider_unavailable", lastError: businessPullFailure("provider_unavailable").message,
      connectionStatus: "connected", leaseToken: null,
    });
    expect(row.nextPullAt?.toISOString()).toBe(later(5).toISOString());
    expect(await s.nextDeadline()).toBe(later(5).getTime());

    clock = later(5);
    await s.runDue(signal());
    row = await sourceRow(source.id);
    expect(row.failureCount).toBe(2);
    expect(row.nextPullAt?.toISOString()).toBe(later(10).toISOString());

    failing = false;
    clock = later(10);
    await s.runDue(signal());
    row = await sourceRow(source.id);
    expect(row).toMatchObject({ failureCount: 0, statusCode: null, lastError: null, connectionStatus: "connected" });
    expect(row.nextPullAt?.toISOString()).toBe(nextDailyPullAt("Europe/Istanbul", "07:00", clock).toISOString());
    expect(await ledgerCount(source.id)).toBe(7);
  });

  it("stops pulling after a permanent failure and logs the transition into error once", async () => {
    const { source } = await seed();
    const fake = fakeProvider(() => { throw new BusinessPullError(businessPullFailure("auth_rejected")); });
    const s = service(fake.provider);
    await s.runDue(signal());
    let row = await sourceRow(source.id);
    expect(row).toMatchObject({ nextPullAt: null, connectionStatus: "error", statusCode: "auth_rejected", failureCount: 1, leaseToken: null });
    expect(await s.nextDeadline()).toBeNull();
    const errors = () => actions(source.id).then((rows) => rows.filter((entry) => entry.action === "business_finance.source_error"));
    expect((await errors()).map((entry) => [entry.actorId, entry.details])).toEqual([
      ["business-finance-pull", { sourceId: source.id, code: "auth_rejected" }],
    ]);
    await s.runDue(signal());
    expect(fake.calls).toHaveLength(1);
    // Re-armed while still in error and failing the same way: no second transition row.
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, source.id));
    await s.runDue(signal());
    row = await sourceRow(source.id);
    expect(row).toMatchObject({ failureCount: 2, nextPullAt: null });
    expect(await errors()).toHaveLength(1);
  });

  it("shows Hata for refused data but keeps retrying at the 6-hour cap, then recovers", async () => {
    const { source } = await seed();
    let shape = true;
    const fake = fakeProvider((input) => {
      if (shape) throw new BusinessPullError(businessPullFailure("response_shape"));
      return batchFor(input);
    });
    const s = service(fake.provider);
    await s.runDue(signal());
    let row = await sourceRow(source.id);
    expect(row).toMatchObject({ connectionStatus: "error", statusCode: "response_shape", failureCount: 1, leaseToken: null });
    expect(row.nextPullAt?.toISOString()).toBe(later(360).toISOString());
    expect(await s.nextDeadline()).toBe(later(360).getTime());
    clock = later(360);
    await s.runDue(signal());
    expect((await actions(source.id)).filter((entry) => entry.action === "business_finance.source_error")).toHaveLength(1);
    shape = false;
    clock = later(360);
    await s.runDue(signal());
    row = await sourceRow(source.id);
    expect(row).toMatchObject({ connectionStatus: "connected", statusCode: null, failureCount: 0 });
    expect(row.connectedAt?.toISOString()).toBe(clock.toISOString());
    expect(await ledgerCount(source.id)).toBe(7);
  });

  it("refuses an unusable key without calling the provider", async () => {
    const { source } = await seed();
    const fake = fakeProvider(batchFor);
    await service(fake.provider, { resolveKey: async () => ({ ok: false, code: "secret_shared" }) }).runDue(signal());
    expect(fake.calls).toHaveLength(0);
    expect(await sourceRow(source.id)).toMatchObject({ connectionStatus: "error", statusCode: "secret_shared", nextPullAt: null });
  });

  it("releases the lease on shutdown and keeps the failure count", async () => {
    const { source } = await seed();
    await db.update(businessDataSources).set({ failureCount: 2 }).where(eq(businessDataSources.id, source.id));
    let entered!: () => void;
    const inside = new Promise<void>((resolve) => { entered = resolve; });
    const fake = fakeProvider((input) => new Promise<NormalizedBusinessBatch>((_resolve, reject) => {
      entered();
      input.signal.addEventListener("abort", () => reject(input.signal.reason), { once: true });
    }));
    const controller = new AbortController();
    const pass = service(fake.provider).runDue(controller.signal);
    await inside;
    expect((await sourceRow(source.id)).leaseToken).not.toBeNull();
    controller.abort(new Error("shutdown"));
    await pass;
    const row = await sourceRow(source.id);
    expect(row).toMatchObject({ leaseToken: null, leaseExpiresAt: null, failureCount: 2, statusCode: null });
    expect(row.nextPullAt?.toISOString()).toBe(clock.toISOString());
    expect(await ledgerCount(source.id)).toBe(0);
  });

  it("drops a late result when the source was disconnected during the pull", async () => {
    const { source } = await seed();
    const fake = fakeProvider(async (input) => {
      await db.update(businessDataSources).set({ nextPullAt: null, connectionStatus: "not_connected" }).where(eq(businessDataSources.id, source.id));
      return batchFor(input);
    });
    await service(fake.provider).runDue(signal());
    expect(await sourceRow(source.id)).toMatchObject({ nextPullAt: null, connectionStatus: "not_connected", leaseToken: null });
    expect(await ledgerCount(source.id)).toBe(0);
    expect(await actions(source.id)).toHaveLength(0);
  });

  it("continues a backfill on the next pass, never splitting a window, and advances its cursor", async () => {
    const { source } = await seed();
    await db.update(businessDataSources).set({ lastDataDay: "2026-11-26", backfillFrom: "2026-09-01" }).where(eq(businessDataSources.id, source.id));
    const fake = fakeProvider(batchFor, 11);
    const s = service(fake.provider, { requestBudget: 25 });
    const windowsOf = (from: number) => fake.calls.slice(from).map((call) => `${call.window.from}..${call.window.to}`);

    await s.runDue(signal());
    expect(windowsOf(0)).toEqual(["2026-11-21..2026-11-27", "2026-10-21..2026-11-20"]);
    let row = await sourceRow(source.id);
    expect(row.backfillCursor).toBe("2026-10-21");
    expect(row.nextPullAt?.toISOString()).toBe(clock.toISOString());

    await s.runDue(signal());
    expect(windowsOf(2)).toEqual(["2026-11-21..2026-11-27", "2026-09-20..2026-10-20"]);
    await s.runDue(signal());
    expect(windowsOf(4)).toEqual(["2026-11-21..2026-11-27", "2026-09-01..2026-09-19"]);
    row = await sourceRow(source.id);
    expect(row.backfillCursor).toBe("2026-09-01");
    expect(row.nextPullAt?.toISOString()).toBe("2026-11-29T04:00:00.000Z");
    expect(await ledgerCount(source.id)).toBe(88);
  });

  it("reads every day of an outage longer than 92 days and shows the re-read progress from the gap (review1a #2)", async () => {
    const { source, company: owner } = await seed();
    // Fully backfilled to 2025-12-01, stopped after 2026-01-01 (a revoked key), reactivated with "6m" (from 2026-06-01).
    await db.update(businessDataSources).set({ lastDataDay: "2026-01-01", backfillFrom: "2026-06-01", backfillCursor: "2025-12-01" })
      .where(eq(businessDataSources.id, source.id));
    const fake = fakeProvider(batchFor, 10); // six windows a claim
    const s = service(fake.provider);
    const windowsOf = (from: number) => fake.calls.slice(from).map((call) => `${call.window.from}..${call.window.to}`);
    const requests = async () => (await actions(source.id)).filter((entry) => entry.action === "business_finance.resend_requested");

    await s.runDue(signal());
    // The capped regular window first (the last 92 days), then the outage's older days oldest first as resend windows.
    expect(windowsOf(0)).toEqual([
      "2026-08-28..2026-09-27", "2026-09-28..2026-10-28", "2026-10-29..2026-11-27",
      "2026-01-02..2026-02-01", "2026-02-02..2026-03-04", "2026-03-05..2026-04-04",
    ]);
    let row = await sourceRow(source.id);
    expect(row).toMatchObject({ lastDataDay: "2026-11-27", resendFrom: "2026-04-05", backfillCursor: "2025-12-01" });
    expect(row.nextPullAt?.toISOString()).toBe(clock.toISOString());
    // The pull logs the gap like a request, with its last day, so the card's re-read progress starts at the gap's first day.
    expect((await requests()).map((entry) => [entry.actorType, entry.actorId, entry.details])).toEqual([
      ["system", "business-finance-pull", { sourceId: source.id, from: "2026-01-02", to: "2026-08-27" }],
    ]);
    const view = await buildSourceView(db, owner.id, row, { settings: null, month: "2026-06", now: clock });
    expect(view.resend).toEqual({ from: "2026-01-02", doneDays: dayDiff("2026-04-05", "2026-01-02"), totalDays: dayDiff("2026-11-27", "2026-01-02") + 1 });
    // Review 1a decision 6: the gap's days the re-read has not reached (2026-04-05..08-27) are neither covered nor
    // backfilled: all of June is missing, and 88 of the 180 asked days are not done.
    const june: string[] = [];
    for (let day = "2026-06-01"; day <= "2026-06-30"; day = addDays(day, 1)) june.push(day);
    expect(view.coverage).toEqual({ daysSoFar: 30, daysWithData: 0, missingDays: june });
    expect(view.backfill).toEqual({ from: "2026-06-01", cursor: "2025-12-01", doneDays: 92, totalDays: 180 });

    // The next passes go on at once: one regular window and five resend windows a claim, until the gap is read.
    await s.runDue(signal());
    expect(windowsOf(6)).toEqual([
      "2026-11-21..2026-11-27",
      "2026-04-05..2026-05-05", "2026-05-06..2026-06-05", "2026-06-06..2026-07-06", "2026-07-07..2026-08-06", "2026-08-07..2026-09-06",
    ]);
    // The re-read passed the gap's last day (it now re-reads days the capped regular window read): June is covered and
    // the backfill is complete again, while the re-read itself runs on.
    const afterGap = await buildSourceView(db, owner.id, await sourceRow(source.id), { settings: null, month: "2026-06", now: clock });
    expect(afterGap.resend).toMatchObject({ from: "2026-01-02" });
    expect(afterGap.coverage).toEqual({ daysSoFar: 30, daysWithData: 30, missingDays: [] });
    expect(afterGap.backfill).toEqual({ from: "2026-06-01", cursor: "2025-12-01", doneDays: 180, totalDays: 180 });
    await s.runDue(signal());
    expect(windowsOf(12)).toEqual(["2026-11-21..2026-11-27", "2026-09-07..2026-10-07", "2026-10-08..2026-11-07", "2026-11-08..2026-11-20"]);
    row = await sourceRow(source.id);
    expect(row).toMatchObject({ resendFrom: null, lastDataDay: "2026-11-27", backfillCursor: "2025-12-01" });
    expect(row.nextPullAt?.toISOString()).toBe("2026-11-29T04:00:00.000Z");
    expect((await buildSourceView(db, owner.id, row, { settings: null, month: "2026-06", now: clock })).resend).toBeNull();
    // No day from the last data to yesterday is left unread, and the gap was logged once.
    const days = await db.selectDistinct({ day: businessLedgerEntries.day }).from(businessLedgerEntries).where(eq(businessLedgerEntries.sourceId, source.id));
    expect(days).toHaveLength(dayDiff("2026-11-27", "2026-01-02") + 1);
    expect(await requests()).toHaveLength(1);
  });

  it("keeps an outage gap when the owner asks for a later re-read while the claim runs", async () => {
    const { source } = await seed();
    await db.update(businessDataSources).set({ lastDataDay: "2026-01-01" }).where(eq(businessDataSources.id, source.id));
    let pulledWindows = 0;
    const fake = fakeProvider(async (input) => {
      pulledWindows += 1;
      // "Şu günden yeniden çek" from 2026-10-01 lands while the first window is pulled.
      if (pulledWindows === 1) await db.update(businessDataSources).set({ resendFrom: "2026-10-01" }).where(eq(businessDataSources.id, source.id));
      return batchFor(input);
    }, 10);
    await service(fake.provider).runDue(signal());
    const row = await sourceRow(source.id);
    // The owner's later day does not drop the outage days this claim did not read yet (2026-04-05 onwards).
    expect(row).toMatchObject({ lastDataDay: "2026-11-27", resendFrom: "2026-04-05" });
    expect(row.nextPullAt?.toISOString()).toBe(clock.toISOString());
    const requests = (await actions(source.id)).filter((entry) => entry.action === "business_finance.resend_requested");
    expect(requests.map((entry) => entry.details)).toEqual([{ sourceId: source.id, from: "2026-01-02", to: "2026-08-27" }]);
  });

  it("pulls a 7-day window from Adapty in the finance zone and re-pulls it idempotently", async () => {
    const { source } = await seed();
    const calls: Array<{ headers: Record<string, string>; body: { chart_id: string; filters: Record<string, unknown> } }> = [];
    // Synthetic answers in the shape Phase 0 recorded: 10.00 revenue, 8.50 proceeds, 7.00 net revenue a day.
    const synthetic = syntheticAdaptyFetcher({ perDay: { gross: 10, proceeds: 8.5, net: 7 } });
    const fetcher = async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { chart_id: string; filters: { date: [string, string]; attribution_status?: string[] } };
      calls.push({ headers: init.headers as Record<string, string>, body });
      return synthetic.fetcher(url, init);
    };
    const provider: BusinessPullProvider = {
      ...adaptyPullProvider,
      pullWindow: (input) => pullAdaptyWindow({ ...input, spacer: createAdaptyRequestSpacer(0) }),
    };
    const s = service(provider, { fetcher });
    await s.runDue(signal());
    expect(calls).toHaveLength(ADAPTY_REQUESTS_PER_WINDOW);
    for (const call of calls) {
      expect(call.headers["Adapty-Tz"]).toBe("Europe/Istanbul");
      expect(call.body.filters.date).toEqual(["2026-11-21", "2026-11-27"]);
    }
    expect(await ledgerCount(source.id)).toBe(21);
    const sum = await db.select({ total: sql<string>`sum(${businessLedgerEntries.usdCents})` }).from(businessLedgerEntries)
      .where(and(eq(businessLedgerEntries.sourceId, source.id), eq(businessLedgerEntries.day, "2026-11-27")));
    expect(Number(sum[0]!.total)).toBe(700); // net revenue 7 $ a day = customers paid − commission − tax

    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, source.id));
    await s.runDue(signal());
    expect(calls).toHaveLength(2 * ADAPTY_REQUESTS_PER_WINDOW);
    expect(await ledgerCount(source.id)).toBe(21);
    const pulled = (await actions(source.id)).filter((entry) => entry.action === "business_finance.source_pulled");
    expect(pulled).toHaveLength(2);
    expect(pulled[1]!.details).toMatchObject({ counts: { ledger: { inserted: 0, unchanged: 21, updated: 0, zeroed: 0 } } });
  });

  it("is woken by a company status change and by archiving (companies.ts notifies)", async () => {
    const { company: owner } = await seed();
    const coordinator = createDeliveryWorkCoordinator({ owner: db, canRun: () => true, canReconcile: () => true, onError: vi.fn() });
    const runDue = vi.fn(async (_signal: AbortSignal) => {});
    const nextDeadline = vi.fn(async () => null);
    try {
      await registerBusinessFinancePullWork(coordinator, { runDue, nextDeadline }).ready;
      expect(runDue).toHaveBeenCalledTimes(1);
      await companyService(db).update(owner.id, { status: "paused" });
      await vi.waitFor(() => expect(runDue).toHaveBeenCalledTimes(2));
      await companyService(db).archive(owner.id);
      await vi.waitFor(() => expect(runDue).toHaveBeenCalledTimes(3));
      expect(coordinator.nextWakeAt()).toBeNull();
    } finally {
      await coordinator.stop();
    }
  });

  it("keeps the idle-sleep blocker exactly while a source holds a stored deadline", async () => {
    const ownerId = randomUUID();
    const now = Date.now();
    const hold = () => ({ ownerId, draining: true, startedAt: new Date(now - 1_000), expiresAt: new Date(now + 60_000), activeRuns: 0, pendingWakes: 0 });
    const read = () => readIdleSleepSafety(db, hold, () => now, ownerId, async () => "none" as const);
    const { source, company: owner } = await seed();
    await db.update(businessDataSources).set({ nextPullAt: null }).where(eq(businessDataSources.id, source.id));
    expect(await read()).toEqual({ version: 1, backgroundWork: "none" });
    await db.update(businessDataSources).set({ nextPullAt: clock }).where(eq(businessDataSources.id, source.id));
    expect(await read()).toEqual({ version: 1, backgroundWork: "present" });
    await db.update(businessFinanceSettings).set({ enabledAt: null }).where(eq(businessFinanceSettings.companyId, owner.id));
    expect(await read()).toEqual({ version: 1, backgroundWork: "none" });
  });

  it("reads the designated key through its system binding and refuses shared, unbound and inactive keys", async () => {
    const { source, company: owner } = await seed();
    const secrets = secretService(db);
    const secret = await secrets.create(owner.id, {
      name: "finans/adapty-ornek-a-synthetic",
      key: "business-finance.synthetic",
      provider: "local_encrypted",
      value: "synthetic-adapty-key",
    }, { userId: "synthetic-owner", agentId: null });
    const target = { id: source.id, companyId: owner.id, secretId: secret.id };
    expect(await resolveBusinessSourceKey(db, target)).toEqual({ ok: false, code: "binding_missing" });
    await secrets.syncSecretRefsForTarget(owner.id, businessSourceSecretTarget(source.id), [
      { secretId: secret.id, configPath: BUSINESS_SOURCE_SECRET_CONFIG_PATH, versionSelector: "latest", required: true },
    ], { replaceAll: true });
    expect(await resolveBusinessSourceKey(db, target)).toEqual({ ok: true, value: "synthetic-adapty-key" });
    const [event] = await db.select().from(secretAccessEvents)
      .where(and(eq(secretAccessEvents.secretId, secret.id), eq(secretAccessEvents.outcome, "success")));
    expect(event).toMatchObject({ consumerType: "system", consumerId: `business-finance-source:${source.id}`, actorType: "system" });

    const [foreign] = await db.insert(companySecretBindings).values({
      companyId: owner.id, secretId: secret.id, targetType: "agent", targetId: randomUUID(), configPath: "env.ADAPTY_API_KEY",
    }).returning();
    expect(await resolveBusinessSourceKey(db, target)).toEqual({ ok: false, code: "secret_shared" });
    await db.delete(companySecretBindings).where(eq(companySecretBindings.id, foreign!.id));

    await db.update(companySecrets).set({ status: "disabled" }).where(eq(companySecrets.id, secret.id));
    expect(await resolveBusinessSourceKey(db, target)).toEqual({ ok: false, code: "secret_inactive" });
    expect(await resolveBusinessSourceKey(db, { ...target, secretId: null })).toEqual({ ok: false, code: "secret_missing" });
    expect(await resolveBusinessSourceKey(db, { ...target, secretId: randomUUID() })).toEqual({ ok: false, code: "secret_missing" });
  });
});
