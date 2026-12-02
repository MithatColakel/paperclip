import { randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import request from "supertest";
import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as codexServer from "@paperclipai/adapter-codex-local/server";
import {
  activityLog,
  agents,
  authUsers,
  businessDataSources,
  businessFinanceSettings,
  businessLedgerEntries,
  businessSourceKeys,
  companies,
  companyMemberships,
  companySecretBindings,
  companySecrets,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import { addDays, dayDiff, type BusinessSourceView, type NormalizedBusinessBatch } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceKeyEntryRoutes } from "../routes/business-finance-key-entry.js";
import * as pullNotifications from "../services/business-finance/pull-notifications.js";
import { businessFinancePullService } from "../services/business-finance/pull-service.js";
import {
  BUSINESS_SOURCE_ERROR_MESSAGES,
  BusinessPullError,
  businessPullFailure,
  nextDailyPullAt,
  nextResendFrom,
  pullWindows,
  resendProgress,
  type BusinessPullProvider,
  type BusinessPullWindowInput,
} from "../services/business-finance/pull-schedule.js";
import { createAdaptyRequestSpacer } from "../services/business-finance/providers/adapty.js";
import { backfillFromChoice, createBusinessSourceTestLimiter } from "../services/business-finance/source-actions.js";
import { businessSourceTestHolds, resolveBusinessSourceKey } from "../services/business-finance/source-credentials.js";
import { buildSourceView } from "../services/business-finance/source-views.js";
import { secretService } from "../services/secrets.js";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): key entry and the source actions of phase 1a (doc/business-finance.md §6.2.5, §7.3, §7.5, §8.4,
 * §8.6): connect (create, rotate, select), "Dene", activate, pull now, disconnect, and "Şu günden yeniden çek" with its
 * pull side. Synthetic data only ("Örnek şirket", "Örnek uygulama …", made-up key values); no test reaches Adapty: the
 * provider `fetch` is a fake.
 */

// 2026-11-28 12:00 in Istanbul: today 28 Nov, yesterday (the last complete day) 27 Nov.
const NOW = new Date("2026-11-28T09:00:00.000Z");
const AS_OF = "2026-11-27";
const FAKE_VALUE = "test-value-not-secret";
const FAKE_VALUE_2 = "test-value-not-secret-2";
const VAULT_VALUE = "test-value-not-secret-vault";
const AGENT_VALUE = "test-value-not-secret-agent";
/** The value a key gets when the owner rotates it on the vault page (Kasa), outside Finance. */
const ROTATED_VALUE = "test-value-not-secret-rotated";
const ALL_VALUES = [FAKE_VALUE, FAKE_VALUE_2, VAULT_VALUE, AGENT_VALUE, ROTATED_VALUE];

// ---------------------------------------------------------------------------
// Pure rules: resend windows, the cursor, progress, history ranges
// ---------------------------------------------------------------------------

describe("re-read windows and progress (pure, §8.4)", () => {
  it("places resend windows after the regular window and before the backfill, oldest first in 31-day chunks", () => {
    const windows = pullWindows({
      asOfDay: AS_OF,
      lastDataDay: "2026-11-26",
      backfillFrom: "2026-06-01",
      backfillCursor: "2026-07-15",
      resendFrom: "2026-08-01",
    });
    expect(windows).toEqual([
      { kind: "regular", from: "2026-11-21", to: "2026-11-27" },
      { kind: "resend", from: "2026-08-01", to: "2026-08-31" },
      { kind: "resend", from: "2026-09-01", to: "2026-10-01" },
      { kind: "resend", from: "2026-10-02", to: "2026-11-01" },
      { kind: "resend", from: "2026-11-02", to: "2026-11-20" },
      { kind: "backfill", from: "2026-06-14", to: "2026-07-14" },
      { kind: "backfill", from: "2026-06-01", to: "2026-06-13" },
    ]);
    // Without a re-read the windows are what they were.
    expect(pullWindows({ asOfDay: AS_OF, lastDataDay: "2026-11-26", backfillFrom: null, backfillCursor: null, resendFrom: null }))
      .toEqual([{ kind: "regular", from: "2026-11-21", to: "2026-11-27" }]);
  });

  it("asks for nothing extra when the day lies in the regular window, honours the chunk size and the oldest day", () => {
    expect(pullWindows({ asOfDay: AS_OF, lastDataDay: "2026-11-26", backfillFrom: null, backfillCursor: null, resendFrom: "2026-11-24" }))
      .toEqual([{ kind: "regular", from: "2026-11-21", to: "2026-11-27" }]);
    // An outage widens the regular window; the re-read stops right before it.
    expect(pullWindows({ asOfDay: AS_OF, lastDataDay: "2026-11-10", backfillFrom: null, backfillCursor: null, resendFrom: "2026-11-01" }))
      .toEqual([
        { kind: "regular", from: "2026-11-11", to: "2026-11-27" },
        { kind: "resend", from: "2026-11-01", to: "2026-11-10" },
      ]);
    // A smaller chunk size (the generic maxWindowDays option; Adapty always uses 31) applies to the re-read too.
    const daily = pullWindows({ asOfDay: AS_OF, lastDataDay: "2026-11-26", backfillFrom: null, backfillCursor: null, resendFrom: "2026-11-05", maxWindowDays: 7 });
    expect(daily.filter((window) => window.kind === "resend")).toEqual([
      { kind: "resend", from: "2026-11-05", to: "2026-11-11" },
      { kind: "resend", from: "2026-11-12", to: "2026-11-18" },
      { kind: "resend", from: "2026-11-19", to: "2026-11-20" },
    ]);
    // A day older than the batch writer accepts starts at the oldest accepted day.
    const old = pullWindows({ asOfDay: AS_OF, lastDataDay: "2026-11-26", backfillFrom: null, backfillCursor: null, resendFrom: "2025-01-01", oldestDay: "2025-10-28" });
    expect(old.find((window) => window.kind === "resend")).toEqual({ kind: "resend", from: "2025-10-28", to: "2025-11-27" });
  });

  it("moves the cursor past the fetched windows and clears it when the re-read is done", () => {
    const windows = pullWindows({ asOfDay: AS_OF, lastDataDay: "2026-11-26", backfillFrom: null, backfillCursor: null, resendFrom: "2026-09-01" });
    expect(windows.map((window) => window.kind)).toEqual(["regular", "resend", "resend", "resend"]);
    expect(nextResendFrom({ resendFrom: "2026-09-01", windows, fetched: 0 })).toBe("2026-09-01");
    expect(nextResendFrom({ resendFrom: "2026-09-01", windows, fetched: 1 })).toBe("2026-09-01");
    expect(nextResendFrom({ resendFrom: "2026-09-01", windows, fetched: 2 })).toBe(windows[2]!.from);
    expect(nextResendFrom({ resendFrom: "2026-09-01", windows, fetched: 4 })).toBeNull();
    // Nothing planned (the key or the provider failed first): the cursor stays.
    expect(nextResendFrom({ resendFrom: "2026-09-01", windows: [], fetched: 0 })).toBe("2026-09-01");
    // A day inside the regular window is done once the regular window was read.
    const inside = pullWindows({ asOfDay: AS_OF, lastDataDay: "2026-11-26", backfillFrom: null, backfillCursor: null, resendFrom: "2026-11-24" });
    expect(nextResendFrom({ resendFrom: "2026-11-24", windows: inside, fetched: 0 })).toBe("2026-11-24");
    expect(nextResendFrom({ resendFrom: "2026-11-24", windows: inside, fetched: 1 })).toBeNull();
    expect(nextResendFrom({ resendFrom: null, windows, fetched: 0 })).toBeNull();
  });

  it("shows the progress from the asked day to yesterday", () => {
    expect(resendProgress({ asOfDay: AS_OF, resendFrom: null, startedFrom: "2026-05-01" })).toBeNull();
    expect(resendProgress({ asOfDay: AS_OF, resendFrom: "2026-05-01", startedFrom: "2026-05-01" })).toEqual({ from: "2026-05-01", doneDays: 0, totalDays: 211 });
    expect(resendProgress({ asOfDay: AS_OF, resendFrom: "2026-09-02", startedFrom: "2026-05-01" })).toEqual({ from: "2026-05-01", doneDays: 124, totalDays: 211 });
    // Without a request row (or a newer one after the cursor) the cursor is the start.
    expect(resendProgress({ asOfDay: AS_OF, resendFrom: "2026-09-02", startedFrom: null })).toEqual({ from: "2026-09-02", doneDays: 0, totalDays: 87 });
    expect(resendProgress({ asOfDay: AS_OF, resendFrom: "2026-09-02", startedFrom: "2026-10-01" })).toEqual({ from: "2026-09-02", doneDays: 0, totalDays: 87 });
  });

  it("maps the history choices to the first day of a month", () => {
    expect(backfillFromChoice("month", AS_OF)).toBe("2026-11-01");
    expect(backfillFromChoice("6m", AS_OF)).toBe("2026-06-01");
    expect(backfillFromChoice("12m", AS_OF)).toBe("2025-12-01");
    expect(backfillFromChoice("12m", "2027-01-31")).toBe("2026-02-01");
  });

  it("limits Dene to five attempts per source and minute, without a timer", () => {
    const limiter = createBusinessSourceTestLimiter();
    for (let index = 0; index < 5; index++) expect(limiter.take("s1", new Date(NOW.getTime() + index * 1000))).toEqual({ ok: true });
    expect(limiter.take("s1", new Date(NOW.getTime() + 10_000))).toEqual({ ok: false, retryAfterSeconds: 50 });
    expect(limiter.take("s2", new Date(NOW.getTime() + 10_000))).toEqual({ ok: true });
    expect(limiter.take("s1", new Date(NOW.getTime() + 60_000))).toEqual({ ok: true });
  });
});

describe("the tested-version rule (pure, §7.3 steps 4–5)", () => {
  it("counts a passing Dene only while the secret is at the version that test read", () => {
    const tested = { secretId: randomUUID(), lastTestOkAt: NOW, lastTestSecretVersion: 2 };
    expect(businessSourceTestHolds(tested, 2)).toBe(true);
    // A key rotated on the vault page after the test, or a secret row that is gone.
    expect(businessSourceTestHolds(tested, 3)).toBe(false);
    expect(businessSourceTestHolds(tested, null)).toBe(false);
    // No stored test (connect and disconnect clear both), a pass without its version, or no key.
    expect(businessSourceTestHolds({ ...tested, lastTestOkAt: null }, 2)).toBe(false);
    expect(businessSourceTestHolds({ ...tested, lastTestSecretVersion: null }, 2)).toBe(false);
    expect(businessSourceTestHolds({ ...tested, secretId: null }, 2)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Routes on embedded Postgres
// ---------------------------------------------------------------------------

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;
if (!embeddedPostgresSupport.supported) {
  console.warn(`Skipping embedded Postgres finance key-entry tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`);
}

type Actor = Record<string, unknown>;

function json(payload: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json", ...headers } });
}

/** A synthetic analytics chart of one day: the money fields with their top-level value and no series. */
function chart(revenue: number | string, proceeds: number | string, net: number | string) {
  const metric = (value: number | string) => ({ value, unit: "USD", data: [] });
  return { data: { revenue: metric(revenue), proceeds: metric(proceeds), net_revenue: metric(net) } };
}
/** "Dene" reads yesterday's revenue chart and its refund chart (made-up figures: 350 / 297.5 / 245, no refunds). */
function okAdapty(body: Record<string, unknown>): Response {
  return json(body.chart_id === "refund_money" ? chart(0, 0, 0) : chart(350, "297.5", 245));
}

describeEmbeddedPostgres("finance key entry routes (routes + postgres)", () => {
  let db!: Db;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let home = "";
  let clock = NOW;
  let adapty: (body: Record<string, unknown>) => Response | Promise<Response> = okAdapty;
  const fetchCalls: Array<{ authorization: string | null; body: Record<string, unknown> }> = [];
  const bodies: string[] = [];

  const company = { a: randomUUID(), b: randomUUID(), c: randomUUID() };
  const users = { owner: `u-${randomUUID()}`, member: `u-${randomUUID()}` };
  const agentId = randomUUID();
  const agentB = randomUUID();
  const actors = {
    owner: {
      type: "board",
      source: "session",
      userId: users.owner,
      companyIds: [company.a, company.c],
      memberships: [
        { companyId: company.a, membershipRole: "owner", status: "active" },
        { companyId: company.c, membershipRole: "owner", status: "active" },
      ],
      isInstanceAdmin: false,
    },
    member: {
      type: "board",
      source: "session",
      userId: users.member,
      companyIds: [company.a],
      memberships: [{ companyId: company.a, membershipRole: "operator", status: "active" }],
      isInstanceAdmin: false,
    },
    agent: { type: "agent", source: "agent_key", companyId: company.a, agentId },
  } satisfies Record<string, Actor>;
  let actor: Actor = actors.owner;

  const fetcher = async (_url: string, init: RequestInit) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    fetchCalls.push({ authorization: headers.Authorization ?? null, body: JSON.parse(String(init.body)) as Record<string, unknown> });
    return adapty(fetchCalls.at(-1)!.body);
  };

  function buildApp(testLimiter = createBusinessSourceTestLimiter(1_000)) {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = actor;
      next();
    });
    testApp.use("/api", businessFinanceKeyEntryRoutes(db, { now: () => clock, fetcher, adaptySpacer: createAdaptyRequestSpacer(0), testLimiter }));
    testApp.use(errorHandler);
    return testApp;
  }
  let app!: ReturnType<typeof buildApp>;

  const base = (companyId = company.a) => `/api/companies/${companyId}/business-finance`;
  async function call(method: "get" | "post", path: string, body?: unknown, companyId = company.a) {
    const req = method === "get" ? request(app).get(`${base(companyId)}${path}`) : request(app).post(`${base(companyId)}${path}`).send(body ?? {});
    const res = await req;
    bodies.push(JSON.stringify(res.body));
    expect(res.headers["cache-control"], `${method} ${path}`).toBe("no-store");
    return res;
  }
  const post = (sourceId: string, action: string, body?: unknown, companyId = company.a) => call("post", `/sources/${sourceId}/${action}`, body, companyId);

  let productCount = 0;
  async function newSource(values: Partial<typeof businessDataSources.$inferInsert> = {}, companyId = company.a) {
    productCount += 1;
    const [project] = await db.insert(projects).values({ companyId, name: `Örnek uygulama ${productCount}` }).returning();
    const service = values.service ?? "adapty";
    const [row] = await db
      .insert(businessDataSources)
      .values({
        companyId,
        key: `${service.replace("_", "-")}-ornek-uygulama-${productCount}`,
        name: `Örnek kaynak ${productCount}`,
        mode: "server_pull",
        service,
        projectId: project!.id,
        ...values,
      })
      .returning();
    return row!;
  }
  const sourceRow = async (id: string) => (await db.select().from(businessDataSources).where(eq(businessDataSources.id, id)))[0]!;
  const secretRow = async (id: string) => (await db.select().from(companySecrets).where(eq(companySecrets.id, id)))[0]!;
  const bindingsOf = (sourceId: string) =>
    db
      .select()
      .from(companySecretBindings)
      .where(and(eq(companySecretBindings.targetType, "system"), eq(companySecretBindings.targetId, `business-finance-source:${sourceId}`)));
  const activities = (sourceId: string, action: string) =>
    db
      .select({ actorType: activityLog.actorType, actorId: activityLog.actorId, entityType: activityLog.entityType, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, sourceId), eq(activityLog.action, action)))
      .orderBy(asc(activityLog.createdAt));

  /** A source with a saved key, a passing Dene and an activation, through the routes. */
  async function connectedSource(value = FAKE_VALUE, companyId = company.a) {
    const source = await newSource({}, companyId);
    expect((await post(source.id, "connect", { credentials: { value } }, companyId)).status).toBe(200);
    adapty = okAdapty;
    expect((await post(source.id, "test", {}, companyId)).body).toMatchObject({ ok: true });
    expect((await post(source.id, "activate", { backfill: "month" }, companyId)).status).toBe(200);
    return sourceRow(source.id);
  }

  /** Runs `act`, and checks the pull queue was told once, inside the transaction and before the row changed. */
  async function expectNotifiedBeforeWrite<T>(sourceId: string, read: (row: typeof businessDataSources.$inferSelect) => T, act: () => Promise<request.Response>) {
    const seen: T[] = [];
    const original = pullNotifications.notifyBusinessPullSchedule;
    const spy = vi.spyOn(pullNotifications, "notifyBusinessPullSchedule").mockImplementation(async (tx) => {
      const [row] = await (tx as Db).select().from(businessDataSources).where(eq(businessDataSources.id, sourceId));
      seen.push(read(row!));
      await original(tx);
    });
    try {
      const before = read(await sourceRow(sourceId));
      const res = await act();
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const after = read(await sourceRow(sourceId));
      expect(seen).toEqual([before]);
      expect(after).not.toEqual(before);
      return res;
    } finally {
      spy.mockRestore();
    }
  }

  beforeAll(async () => {
    home = await realpath(await mkdtemp(join(tmpdir(), "paperclip-finance-key-entry-")));
    // The account-home secret lock and the local vault key live under this test's own home.
    vi.stubEnv("PAPERCLIP_HOME", home);
    vi.stubEnv("PAPERCLIP_INSTANCE_ID", "finance-key-entry-test");
    vi.stubEnv("PAPERCLIP_SECRETS_MASTER_KEY_FILE", join(home, "master.key"));
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-key-entry-");
    db = createDb(tempDb.connectionString);
    app = buildApp();
    const prefix = (id: string) => `K${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
      { id: company.c, name: "Üçüncü örnek şirket", issuePrefix: prefix(company.c) },
    ]);
    await db.insert(authUsers).values(
      Object.entries(users).map(([name, id]) => ({ id, name: `${name} kişi`, email: `${name}@example.test`, createdAt: NOW, updatedAt: NOW })),
    );
    await db.insert(companyMemberships).values([
      { companyId: company.a, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.c, principalType: "user", principalId: users.owner, status: "active", membershipRole: "owner" },
      { companyId: company.a, principalType: "user", principalId: users.member, status: "active", membershipRole: "operator" },
    ]);
    await db.insert(agents).values([
      { id: agentId, companyId: company.a, name: "Örnek ajan", role: "engineer", status: "idle" },
      { id: agentB, companyId: company.b, name: "Başka şirketin ajanı", role: "engineer", status: "idle" },
    ]);
    await db.insert(businessFinanceSettings).values([
      { companyId: company.a, enabledAt: NOW, enabledByUserId: users.owner },
      { companyId: company.b, enabledAt: NOW, enabledByUserId: users.owner },
      { companyId: company.c, enabledAt: NOW, enabledByUserId: users.owner },
    ]);
  }, 90_000);

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
    vi.unstubAllEnvs();
    if (home) await rm(home, { recursive: true, force: true });
  });

  // -------------------------------------------------------------------------
  // The pull side of "Şu günden yeniden çek" (company C, first: nothing else is due there)
  // -------------------------------------------------------------------------

  describe("re-read through the pull (§8.4)", () => {
    const pulled: Array<{ from: string; to: string }> = [];
    let onWindow: (input: BusinessPullWindowInput, index: number) => Promise<void> | void = () => {};
    const provider: BusinessPullProvider = {
      maxWindowDays: () => 31,
      requestsForWindow: () => 11,
      createClaimState: () => ({}),
      async pullWindow(input) {
        pulled.push(input.window);
        await onWindow(input, pulled.length - 1);
        const ledger: NormalizedBusinessBatch["ledger"] = [];
        for (let day = input.window.from; day <= input.window.to; day = addDays(day, 1)) {
          ledger.push({ day, category: "customers_paid", amountCents: "10000.0000000", subscriptionKind: "renewal", acquisition: "organic" });
        }
        return { batchKey: input.batchKey, window: input.window, currency: "USD", providerTimeZone: null, ledger, measures: [], campaigns: [], cohorts: [] };
      },
    };
    const service = () =>
      businessFinancePullService(db, {
        now: () => clock,
        resolveKey: async () => ({ ok: true, value: "synthetic-key-not-secret" }),
        providers: { adapty: provider },
      });

    it("re-reads from the asked day over several claims, keeps the cursor between them, then clears it", async () => {
      clock = NOW;
      pulled.length = 0;
      const source = await newSource({ connectionStatus: "connected", connectedAt: NOW, lastSuccessAt: NOW, lastDataDay: "2026-11-26" }, company.c);
      const asked = await post(source.id, "resend", { from: "2026-05-01" }, company.c);
      expect(asked.status, JSON.stringify(asked.body)).toBe(200);
      expect((asked.body as BusinessSourceView).resend).toEqual({ from: "2026-05-01", doneDays: 0, totalDays: 211 });
      expect((asked.body as BusinessSourceView).nextPullAt).toBe(NOW.toISOString());

      const pull = service();
      const first = await pull.claimNextDue(clock, randomUUID());
      expect(first?.id).toBe(source.id);
      expect(await pull.pullOne(first!, first!.leaseToken!, new AbortController().signal)).toEqual({ kind: "success", windows: 5, windowsLeft: true });
      expect(pulled).toEqual([
        { from: "2026-11-21", to: "2026-11-27" },
        { from: "2026-05-01", to: "2026-05-31" },
        { from: "2026-06-01", to: "2026-07-01" },
        { from: "2026-07-02", to: "2026-08-01" },
        { from: "2026-08-02", to: "2026-09-01" },
      ]);
      // The pull's outcome write is the only writer of its cursor (the batch writer leaves resend_from alone for pull
      // batches, §6.6.8): it now stands on the day after the last fetched re-read window.
      let row = await sourceRow(source.id);
      expect(row.resendFrom).toBe("2026-09-02");
      expect(row.nextPullAt?.toISOString()).toBe(clock.toISOString());
      const view = await buildSourceView(db, company.c, row, { settings: null, month: "2026-11", now: clock });
      expect(view.resend).toEqual({ from: "2026-05-01", doneDays: dayDiff("2026-09-02", "2026-05-01"), totalDays: 211 });

      const second = await pull.claimNextDue(clock, randomUUID());
      expect(second?.id).toBe(source.id);
      expect(await pull.pullOne(second!, second!.leaseToken!, new AbortController().signal)).toEqual({ kind: "success", windows: 4, windowsLeft: false });
      expect(pulled.slice(5)).toEqual([
        { from: "2026-11-21", to: "2026-11-27" },
        { from: "2026-09-02", to: "2026-10-02" },
        { from: "2026-10-03", to: "2026-11-02" },
        { from: "2026-11-03", to: "2026-11-20" },
      ]);
      row = await sourceRow(source.id);
      expect(row.resendFrom).toBeNull();
      expect(row.nextPullAt?.toISOString()).toBe(nextDailyPullAt("Europe/Istanbul", "07:00", clock).toISOString());
      expect((await buildSourceView(db, company.c, row, { settings: null, month: "2026-11", now: clock })).resend).toBeNull();
      const [{ count }] = await db
        .select({ count: sql<number>`count(distinct ${businessLedgerEntries.day})::int` })
        .from(businessLedgerEntries)
        .where(eq(businessLedgerEntries.sourceId, source.id));
      expect(count).toBe(dayDiff(AS_OF, "2026-05-01") + 1);
    });

    it("keeps the owner's new day when it is asked while a claim runs, and a failure keeps the cursor", async () => {
      clock = NOW;
      pulled.length = 0;
      const source = await newSource({ connectionStatus: "connected", connectedAt: NOW, lastSuccessAt: NOW, lastDataDay: "2026-11-26", nextPullAt: NOW }, company.c);
      onWindow = async (_input, index) => {
        if (index === 0) expect((await post(source.id, "resend", { from: "2026-10-01" }, company.c)).status).toBe(200);
      };
      const pull = service();
      const claimed = await pull.claimNextDue(clock, randomUUID());
      expect(claimed?.id).toBe(source.id);
      expect(await pull.pullOne(claimed!, claimed!.leaseToken!, new AbortController().signal)).toEqual({ kind: "success", windows: 1, windowsLeft: false });
      let row = await sourceRow(source.id);
      expect(row.resendFrom).toBe("2026-10-01");
      expect(row.nextPullAt?.toISOString()).toBe(clock.toISOString());

      // The next claim fails on its second re-read window: the first one is written and the cursor moves past it.
      onWindow = (_input, index) => {
        if (index === 3) throw new BusinessPullError(businessPullFailure("provider_unavailable"));
      };
      const again = await pull.claimNextDue(clock, randomUUID());
      expect(await pull.pullOne(again!, again!.leaseToken!, new AbortController().signal)).toMatchObject({ kind: "failure", code: "provider_unavailable", windows: 2 });
      expect(pulled.slice(1)).toEqual([
        { from: "2026-11-21", to: "2026-11-27" },
        { from: "2026-10-01", to: "2026-10-31" },
        { from: "2026-11-01", to: "2026-11-20" },
      ]);
      row = await sourceRow(source.id);
      expect(row.resendFrom).toBe("2026-11-01");
      expect(row.failureCount).toBe(1);
      onWindow = () => {};
    });
  });

  // -------------------------------------------------------------------------
  // Key entry
  // -------------------------------------------------------------------------

  describe("connect, Dene and activate (§7.3)", () => {
    let source!: typeof businessDataSources.$inferSelect;
    let createdSecretId = "";

    it("creates a Finance key, binds it to the source and never answers with the value", async () => {
      clock = NOW;
      source = await newSource();
      const res = await expectNotifiedBeforeWrite(source.id, (row) => row.connectionStatus, () => post(source.id, "connect", { credentials: { value: FAKE_VALUE } }));
      const view = res.body as BusinessSourceView;
      expect(view).toMatchObject({
        id: source.id,
        displayStatus: "setting_up",
        secret: { configured: true, origin: "created", latestVersion: 1 },
        lastTestOkAt: null,
        nextPullAt: null,
        lateAfterHours: 36,
        resend: null,
      });
      const row = await sourceRow(source.id);
      expect(row).toMatchObject({ connectionStatus: "setting_up", secretOrigin: "created", lastTestOkAt: null, lastTestSecretVersion: null, nextPullAt: null });
      createdSecretId = row.secretId!;
      const secret = await secretRow(createdSecretId);
      expect(secret.name).toMatch(new RegExp(`^finans/${source.key}-[0-9a-f]{8}$`));
      expect(secret.key).toMatch(new RegExp(`^business-finance\\.${source.id}\\.[0-9a-f]{8}$`));
      expect(secret.providerMetadata).toEqual({ businessFinance: { sourceId: source.id, service: "adapty" } });
      expect(secret.description).toBe("Finans › Kaynaklar ekranından yönetilir. Ajana bağlama.");
      expect(await bindingsOf(source.id)).toMatchObject([{ secretId: createdSecretId, configPath: "business_finance.api_key", versionSelector: "latest" }]);
      expect(await resolveBusinessSourceKey(db, row)).toEqual({ ok: true, value: FAKE_VALUE });
      expect(await activities(source.id, "business_finance.source_key_saved")).toEqual([
        { actorType: "user", actorId: users.owner, entityType: "business_data_source", details: { sourceId: source.id, mode: "created", secretVersion: 1 } },
      ]);
    });

    it("takes the account-home secret lock before any row lock", async () => {
      const original = codexServer.withAccountHomeSecretMutationLock;
      let probed = false;
      const spy = vi.spyOn(codexServer, "withAccountHomeSecretMutationLock").mockImplementation(async (env, companyId, work) => {
        if (companyId === company.a && !probed) {
          probed = true;
          // Another connection must lock the source row NOWAIT at the first lock attempt: no transaction holds it yet.
          await db.transaction(async (tx) => {
            await tx.execute(sql`select 1 from business_data_sources where id = ${source.id} for update nowait`);
          });
        }
        return original(env, companyId, work);
      });
      try {
        const res = await post(source.id, "connect", { credentials: { value: FAKE_VALUE_2 } });
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(probed).toBe(true);
      } finally {
        spy.mockRestore();
      }
      // A second value rotates Finance's own key: same secret, next version.
      const row = await sourceRow(source.id);
      expect(row.secretId).toBe(createdSecretId);
      expect((await secretRow(createdSecretId)).latestVersion).toBe(2);
      expect(await resolveBusinessSourceKey(db, row)).toEqual({ ok: true, value: FAKE_VALUE_2 });
      expect((await activities(source.id, "business_finance.source_key_saved")).at(-1)?.details).toEqual({ sourceId: source.id, mode: "rotated", secretVersion: 2 });
    });

    it("lists vault secrets without values and refuses shared, inactive and unknown picks", async () => {
      const secrets = secretService(db);
      const shared = await secrets.create(company.a, { name: "Örnek ajan anahtarı", key: "ornek_agent_key", provider: "local_encrypted", value: AGENT_VALUE }, { userId: users.owner });
      await db.insert(companySecretBindings).values({ companyId: company.a, secretId: shared.id, targetType: "agent", targetId: agentId, configPath: "env.ORNEK_KEY" });
      const disabled = await secrets.create(company.a, { name: "Örnek kapalı anahtar", key: "ornek_disabled_key", provider: "local_encrypted", value: AGENT_VALUE }, { userId: users.owner });
      await secrets.update(disabled.id, { status: "disabled" });
      const free = await secrets.create(company.a, { name: "Örnek kasa anahtarı", key: "ornek_vault_key", provider: "local_encrypted", value: VAULT_VALUE }, { userId: users.owner });
      const foreign = await secrets.create(company.b, { name: "Başka şirketin anahtarı", key: "baska_key", provider: "local_encrypted", value: AGENT_VALUE }, { userId: users.owner });

      const options = await call("get", `/sources/${source.id}/secret-options`);
      expect(options.status, JSON.stringify(options.body)).toBe(200);
      const byId = new Map((options.body.options as Array<Record<string, unknown>>).map((option) => [option.secretId, option]));
      expect(byId.get(free.id)).toMatchObject({ name: "Örnek kasa anahtarı", key: "ornek_vault_key", selectable: true, reason: null, usedByAgents: 0, usedElsewhere: 0, designatedForFinance: false });
      expect(byId.get(shared.id)).toMatchObject({ selectable: false, reason: "bound_to_agent", usedByAgents: 1, usedElsewhere: 0 });
      // The source's own key counts its own binding for nothing.
      expect(byId.get(createdSecretId)).toMatchObject({ selectable: true, designatedForFinance: true, usedByAgents: 0, usedElsewhere: 0 });
      expect(byId.has(disabled.id)).toBe(false);
      expect(byId.has(foreign.id)).toBe(false);
      expect(Object.keys(byId.get(free.id) as object).sort()).toEqual(
        ["createdAt", "designatedForFinance", "key", "lastRotatedAt", "latestVersion", "name", "reason", "secretId", "selectable", "usedByAgents", "usedElsewhere"],
      );

      const refused: Array<[string, number, string]> = [
        [shared.id, 409, "business_finance_secret_shared"],
        [disabled.id, 422, "secret_not_selectable"],
        [randomUUID(), 404, "not_found"],
        [foreign.id, 404, "not_found"],
      ];
      for (const [secretId, status, code] of refused) {
        const res = await post(source.id, "connect", { secretId });
        expect(res.status, JSON.stringify(res.body)).toBe(status);
        expect(res.body.code).toBe(code);
      }
      // Nothing changed for the source.
      expect((await sourceRow(source.id)).secretId).toBe(createdSecretId);

      // A free vault secret is selected; Finance's replaced key is archived with a rename.
      const picked = await post(source.id, "connect", { secretId: free.id });
      expect(picked.status, JSON.stringify(picked.body)).toBe(200);
      expect(picked.body.secret).toMatchObject({ configured: true, origin: "selected" });
      const row = await sourceRow(source.id);
      expect(row).toMatchObject({ secretId: free.id, secretOrigin: "selected" });
      expect(await bindingsOf(source.id)).toMatchObject([{ secretId: free.id }]);
      const replaced = await secretRow(createdSecretId);
      expect(replaced.status).toBe("archived");
      expect(replaced.name).toMatch(/ · değiştirildi 2026-11-28$/);
      expect((await activities(source.id, "business_finance.source_key_saved")).at(-1)?.details).toEqual({ sourceId: source.id, mode: "selected", secretVersion: 1 });
      // Malformed bodies: both shapes at once, an empty value, an unknown key.
      for (const body of [{ secretId: free.id, credentials: { value: "x" } }, { credentials: { value: "  " } }, { credentials: { value: "x", extra: 1 } }, {}]) {
        expect((await post(source.id, "connect", body)).status, JSON.stringify(body)).toBe(400);
      }
    });

    it("Dene reads yesterday with the saved key and stores the passing test", async () => {
      fetchCalls.length = 0;
      adapty = okAdapty;
      const res = await post(source.id, "test");
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body).toEqual({ ok: true, day: AS_OF, customersPaidCents: "35000.0000000", proceedsCents: "29750.0000000", netCents: "24500.0000000" });
      // Yesterday's revenue and refund charts, read with the vault value the source is bound to.
      expect(fetchCalls.map((entry) => entry.body.chart_id)).toEqual(["revenue", "refund_money"]);
      for (const entry of fetchCalls) {
        expect(entry.authorization).toBe(`Api-Key ${VAULT_VALUE}`);
        expect(entry.body).toMatchObject({ filters: { date: [AS_OF, AS_OF] } });
      }
      const row = await sourceRow(source.id);
      expect(row.lastTestOkAt?.toISOString()).toBe(clock.toISOString());
      // The vault version the read used (the picked secret's first version): activation needs it to be the latest.
      expect(row.lastTestSecretVersion).toBe(1);
      expect((await secretRow(row.secretId!)).latestVersion).toBe(1);
      expect(row.connectionStatus).toBe("setting_up");
      expect((await activities(source.id, "business_finance.source_tested")).at(-1)?.details).toEqual({ sourceId: source.id, ok: true, code: null });
    });

    it("Dene answers each failure as ok:false with its code and message", async () => {
      const cases: Array<[string, (body: Record<string, unknown>) => Response | Promise<Response>]> = [
        ["auth_rejected", () => json({ errors: [] }, 401)],
        ["rate_limited", () => json({ errors: [] }, 429)],
        ["provider_unavailable", () => json({ errors: [] }, 503)],
        ["provider_unavailable", () => Promise.reject(new TypeError("fetch failed"))],
        ["bad_request", () => json({ errors: [] }, 400)],
        ["response_shape", () => json({ data: { other: { value: 1 } } })],
      ];
      for (const [code, answer] of cases) {
        adapty = answer;
        const res = await post(source.id, "test");
        expect(res.status, code).toBe(200);
        expect(res.body, code).toEqual({ ok: false, code, message: BUSINESS_SOURCE_ERROR_MESSAGES[code as keyof typeof BUSINESS_SOURCE_ERROR_MESSAGES] });
      }
      adapty = okAdapty;
      const row = await sourceRow(source.id);
      // A failed test leaves the stored pass and its version as they were.
      expect(row).toMatchObject({ lastTestOkAt: NOW, lastTestSecretVersion: 1 });
      // Key problems are found before the provider is called.
      fetchCalls.length = 0;
      await db.insert(companySecretBindings).values({ companyId: company.a, secretId: row.secretId!, targetType: "agent", targetId: agentId, configPath: "env.FINANS_KEY" });
      expect((await post(source.id, "test")).body).toMatchObject({ ok: false, code: "secret_shared" });
      await db.delete(companySecretBindings).where(and(eq(companySecretBindings.secretId, row.secretId!), eq(companySecretBindings.targetType, "agent")));
      await db.delete(companySecretBindings).where(eq(companySecretBindings.targetId, `business-finance-source:${source.id}`));
      expect((await post(source.id, "test")).body).toMatchObject({ ok: false, code: "binding_missing" });
      await db.insert(companySecretBindings).values({ companyId: company.a, secretId: row.secretId!, targetType: "system", targetId: `business-finance-source:${source.id}`, configPath: "business_finance.api_key" });
      await secretService(db).update(row.secretId!, { status: "disabled" });
      expect((await post(source.id, "test")).body).toMatchObject({ ok: false, code: "secret_inactive" });
      await secretService(db).update(row.secretId!, { status: "active" });
      expect(fetchCalls).toHaveLength(0);
      expect((await activities(source.id, "business_finance.source_tested")).at(-1)?.details).toEqual({ sourceId: source.id, ok: false, code: "secret_inactive" });
      // No key at all: 409. A device source: 409 source_wrong_mode.
      const bare = await newSource();
      expect((await post(bare.id, "test")).body.code).toBe("secret_missing");
      const device = await newSource({ mode: "device_push", service: "apple_ads" });
      expect((await post(device.id, "test")).body.code).toBe("source_wrong_mode");
    });

    it("allows five Dene per minute per source, then 429 with Retry-After", async () => {
      const limited = buildApp(createBusinessSourceTestLimiter());
      const first = await connectedSource(FAKE_VALUE);
      const other = await connectedSource(FAKE_VALUE);
      adapty = okAdapty;
      const tryTest = (id: string) => request(limited).post(`${base()}/sources/${id}/test`).send({});
      for (let index = 0; index < 5; index++) expect((await tryTest(first.id)).status).toBe(200);
      const refused = await tryTest(first.id);
      expect(refused.status).toBe(429);
      expect(refused.headers["retry-after"]).toBe("60");
      expect(refused.headers["cache-control"]).toBe("no-store");
      expect(refused.body.code).toBeUndefined();
      expect((await tryTest(other.id)).status).toBe(200);
      clock = new Date(NOW.getTime() + 60_000);
      expect((await tryTest(first.id)).status).toBe(200);
      clock = NOW;
    });

    it("refuses activation before a passing test and connects with the chosen history after one", async () => {
      const fresh = await newSource();
      expect((await post(fresh.id, "activate", { backfill: "6m" })).body.code).toBe("source_not_tested");
      expect((await post(fresh.id, "connect", { credentials: { value: FAKE_VALUE } })).status).toBe(200);
      const early = await post(fresh.id, "activate", { backfill: "6m" });
      expect(early.status).toBe(409);
      expect(early.body.code).toBe("source_not_tested");
      expect((await post(fresh.id, "activate", { backfill: "2y" })).status).toBe(400);
      expect((await post(fresh.id, "test")).body.ok).toBe(true);
      const res = await expectNotifiedBeforeWrite(fresh.id, (row) => row.nextPullAt?.toISOString() ?? null, () => post(fresh.id, "activate", { backfill: "6m" }));
      expect(res.body).toMatchObject({ displayStatus: "connected", nextPullAt: NOW.toISOString(), backfill: { from: "2026-06-01" } });
      expect((await activities(fresh.id, "business_finance.source_activated")).at(-1)?.details).toEqual({ sourceId: fresh.id, backfillFrom: "2026-06-01" });
      // Re-entering a key pauses pulls until a new test and activation; the history range stays.
      expect(await sourceRow(fresh.id)).toMatchObject({ lastTestSecretVersion: 1 });
      const again = await post(fresh.id, "connect", { credentials: { value: FAKE_VALUE_2 } });
      expect(again.body).toMatchObject({ displayStatus: "setting_up", nextPullAt: null, lastTestOkAt: null, backfill: { from: "2026-06-01" } });
      // Connect clears the stored test with its version (Finance rotated its own key to version 2).
      expect(await sourceRow(fresh.id)).toMatchObject({ lastTestOkAt: null, lastTestSecretVersion: null });
      expect((await secretRow((await sourceRow(fresh.id)).secretId!)).latestVersion).toBe(2);
      expect((await post(fresh.id, "activate", { backfill: "6m" })).body.code).toBe("source_not_tested");
      expect((await post(fresh.id, "test")).body.ok).toBe(true);
      expect(await sourceRow(fresh.id)).toMatchObject({ lastTestOkAt: NOW, lastTestSecretVersion: 2 });
      expect((await post(fresh.id, "activate", { backfill: "6m" })).status).toBe(200);
    });

    it("a passing Dene on a source in error reconnects it and pulls at once", async () => {
      const broken = await connectedSource(FAKE_VALUE);
      await db
        .update(businessDataSources)
        .set({ connectionStatus: "error", statusCode: "auth_rejected", lastError: "x", nextPullAt: null, failureCount: 3 })
        .where(eq(businessDataSources.id, broken.id));
      adapty = okAdapty;
      const res = await expectNotifiedBeforeWrite(broken.id, (row) => `${row.connectionStatus}:${row.nextPullAt?.toISOString() ?? "-"}`, () => post(broken.id, "test"));
      expect(res.body.ok).toBe(true);
      expect(await sourceRow(broken.id)).toMatchObject({ connectionStatus: "connected", statusCode: null, lastError: null, failureCount: 0, nextPullAt: NOW, lastTestSecretVersion: 1 });
    });
  });

  // The tested-version rule: a key rotated on the vault page (Kasa) after "Dene" needs a new "Dene".
  describe("the tested-version rule (§7.3 steps 4–5)", () => {
    it("refuses activation after the key was rotated on the vault page, until Dene passes on the new version", async () => {
      clock = NOW;
      adapty = okAdapty;
      const secrets = secretService(db);
      const vault = await secrets.create(company.a, { name: "Örnek döndürülen kasa anahtarı", key: "ornek_rotated_vault_key", provider: "local_encrypted", value: VAULT_VALUE }, { userId: users.owner });
      const cases = [["created", { credentials: { value: FAKE_VALUE } }, FAKE_VALUE], ["selected", { secretId: vault.id }, VAULT_VALUE]] as const;
      for (const [origin, body, value] of cases) {
        const source = await newSource();
        expect((await post(source.id, "connect", body)).status, origin).toBe(200);
        fetchCalls.length = 0;
        expect((await post(source.id, "test")).body, origin).toMatchObject({ ok: true });
        expect(fetchCalls.map((entry) => entry.authorization), origin).toEqual([`Api-Key ${value}`, `Api-Key ${value}`]);
        const tested = await sourceRow(source.id);
        expect(tested, origin).toMatchObject({ secretOrigin: origin, lastTestOkAt: NOW, lastTestSecretVersion: 1 });

        // The owner rotates the key on the vault page (Kasa), outside Finance: the stored pass was of version 1.
        await secrets.rotate(tested.secretId!, { value: ROTATED_VALUE }, { userId: users.owner });
        expect((await secretRow(tested.secretId!)).latestVersion, origin).toBe(2);
        const notify = vi.spyOn(pullNotifications, "notifyBusinessPullSchedule");
        try {
          const refused = await post(source.id, "activate", { backfill: "month" });
          expect(refused.status, origin).toBe(409);
          expect(refused.body.code, origin).toBe("source_not_tested");
          // Refused before the pull queue hears of anything.
          expect(notify, origin).not.toHaveBeenCalled();
        } finally {
          notify.mockRestore();
        }
        // Nothing changed: still being set up, nothing scheduled, the old pass kept but not counted, no activation row.
        expect(await sourceRow(source.id), origin).toMatchObject({ connectionStatus: "setting_up", nextPullAt: null, backfillFrom: null, lastTestOkAt: NOW, lastTestSecretVersion: 1 });
        expect(await activities(source.id, "business_finance.source_activated"), origin).toEqual([]);

        // A new Dene reads the rotated value and stores version 2; activation then goes through.
        fetchCalls.length = 0;
        expect((await post(source.id, "test")).body, origin).toMatchObject({ ok: true });
        expect(fetchCalls.map((entry) => entry.authorization), origin).toEqual([`Api-Key ${ROTATED_VALUE}`, `Api-Key ${ROTATED_VALUE}`]);
        expect(await sourceRow(source.id), origin).toMatchObject({ lastTestOkAt: NOW, lastTestSecretVersion: 2 });
        const activated = await post(source.id, "activate", { backfill: "month" });
        expect(activated.status, `${origin} ${JSON.stringify(activated.body)}`).toBe(200);
        expect(activated.body, origin).toMatchObject({ displayStatus: "connected", nextPullAt: NOW.toISOString() });
        expect((await activities(source.id, "business_finance.source_activated")).map((row) => row.details), origin).toEqual([{ sourceId: source.id, backfillFrom: "2026-11-01" }]);
      }
    });

    it("does not store a pass when the key is rotated on the vault page while Dene reads", async () => {
      clock = NOW;
      const source = await newSource();
      expect((await post(source.id, "connect", { credentials: { value: FAKE_VALUE } })).status).toBe(200);
      const { secretId } = await sourceRow(source.id);
      let rotated = false;
      adapty = async (body) => {
        if (!rotated) {
          rotated = true;
          await secretService(db).rotate(secretId!, { value: ROTATED_VALUE }, { userId: users.owner });
        }
        return okAdapty(body);
      };
      try {
        // The read itself passed with version 1, but the key is version 2 by the time the result is written.
        expect((await post(source.id, "test")).body).toMatchObject({ ok: true });
      } finally {
        adapty = okAdapty;
      }
      expect(rotated).toBe(true);
      expect(await sourceRow(source.id)).toMatchObject({ lastTestOkAt: null, lastTestSecretVersion: null });
      // The attempt is still logged as it went.
      expect((await activities(source.id, "business_finance.source_tested")).at(-1)?.details).toEqual({ sourceId: source.id, ok: true, code: null });
      expect((await post(source.id, "activate", { backfill: "month" })).body.code).toBe("source_not_tested");
      expect((await post(source.id, "test")).body).toMatchObject({ ok: true });
      expect(await sourceRow(source.id)).toMatchObject({ lastTestOkAt: NOW, lastTestSecretVersion: 2 });
      expect((await post(source.id, "activate", { backfill: "month" })).status).toBe(200);
    });
  });

  // -------------------------------------------------------------------------
  // Pull now, disconnect, re-read
  // -------------------------------------------------------------------------

  describe("pull now, disconnect and re-read", () => {
    it("pulls now only for a connected source without a running pull", async () => {
      const source = await connectedSource(FAKE_VALUE);
      const later = new Date(NOW.getTime() + 3_600_000);
      await db.update(businessDataSources).set({ nextPullAt: later, leaseToken: randomUUID(), leaseExpiresAt: new Date(NOW.getTime() + 60_000) }).where(eq(businessDataSources.id, source.id));
      const running = await post(source.id, "pull-now");
      expect(running.status).toBe(409);
      expect(running.body.code).toBe("source_pull_running");
      await db.update(businessDataSources).set({ leaseExpiresAt: new Date(NOW.getTime() - 1_000) }).where(eq(businessDataSources.id, source.id));
      const res = await expectNotifiedBeforeWrite(source.id, (row) => row.nextPullAt?.toISOString() ?? null, () => post(source.id, "pull-now"));
      expect(res.body.nextPullAt).toBe(NOW.toISOString());
      expect(await activities(source.id, "business_finance.source_pull_requested")).toHaveLength(1);
      const unconnected = await newSource();
      expect((await post(unconnected.id, "pull-now")).body.code).toBe("source_not_connected");
      const device = await newSource({ mode: "device_push", service: "apple_ads" });
      expect((await post(device.id, "pull-now")).body.code).toBe("source_wrong_mode");
    });

    it("disconnect removes the binding, archives a created key and leaves a selected one alone", async () => {
      const created = await connectedSource(FAKE_VALUE);
      await db.update(businessDataSources).set({ leaseToken: randomUUID(), leaseExpiresAt: new Date(NOW.getTime() + 60_000), resendFrom: "2026-11-01" }).where(eq(businessDataSources.id, created.id));
      const res = await expectNotifiedBeforeWrite(created.id, (row) => row.connectionStatus, () => post(created.id, "disconnect"));
      expect(res.body).toMatchObject({ displayStatus: "not_connected", secret: { configured: false, origin: null }, nextPullAt: null, lastTestOkAt: null });
      expect(await bindingsOf(created.id)).toEqual([]);
      const archived = await secretRow(created.secretId!);
      expect(archived.status).toBe("archived");
      expect(archived.name).toMatch(/ · kesildi 2026-11-28$/);
      expect(created).toMatchObject({ lastTestSecretVersion: 1 });
      expect(await sourceRow(created.id)).toMatchObject({
        connectionStatus: "not_connected",
        secretId: null,
        secretOrigin: null,
        lastTestOkAt: null,
        lastTestSecretVersion: null,
        nextPullAt: null,
        leaseToken: null,
        leaseExpiresAt: null,
        disconnectedAt: NOW,
        backfillFrom: "2026-11-01",
      });
      expect(await resolveBusinessSourceKey(db, { ...created, secretId: created.secretId })).toMatchObject({ ok: false });
      expect((await activities(created.id, "business_finance.source_disconnected")).at(-1)?.details).toEqual({
        sourceId: created.id,
        secretArchived: true,
        keysRevoked: 0,
        setupCancelled: false,
      });

      const vault = await secretService(db).create(company.a, { name: "Örnek seçilen anahtar", key: "ornek_selected_key", provider: "local_encrypted", value: VAULT_VALUE }, { userId: users.owner });
      const selected = await newSource();
      expect((await post(selected.id, "connect", { secretId: vault.id })).status).toBe(200);
      expect((await post(selected.id, "disconnect")).status).toBe(200);
      expect(await secretRow(vault.id)).toMatchObject({ status: "active", name: "Örnek seçilen anahtar" });
      expect(await bindingsOf(selected.id)).toEqual([]);
      expect((await activities(selected.id, "business_finance.source_disconnected")).at(-1)?.details).toMatchObject({ secretArchived: false });

      const manual = await newSource({ mode: "manual", service: "manual_expenses", projectId: null });
      expect((await post(manual.id, "disconnect")).body.code).toBe("source_wrong_mode");
    });

    it("disconnect of a device source revokes its keys (suspected leak)", async () => {
      const device = await newSource({ mode: "device_push", service: "apple_ads", connectionStatus: "connected", connectedAt: NOW });
      await db.insert(businessSourceKeys).values({
        companyId: company.a,
        sourceId: device.id,
        publicKeySpki: "-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----",
        fingerprint: randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64),
        state: "active",
        activatedAt: NOW,
      });
      const res = await post(device.id, "disconnect", { reason: "leak_suspected" });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.displayStatus).toBe("not_connected");
      const keys = await db.select().from(businessSourceKeys).where(eq(businessSourceKeys.sourceId, device.id));
      expect(keys).toMatchObject([{ state: "revoked", revokedReason: "leak_suspected" }]);
      expect((await activities(device.id, "business_finance.source_disconnected")).at(-1)?.details).toEqual({
        sourceId: device.id,
        secretArchived: false,
        keysRevoked: 1,
        setupCancelled: false,
      });
      expect((await post(device.id, "disconnect", { reason: "other" })).status).toBe(400);
    });

    it("archive removes a source that takes no data, revokes its pending keys and refuses connected and manual ones", async () => {
      // A device source still waiting for its setup: its pending key is revoked and the source leaves the list.
      const device = await newSource({ mode: "device_push", service: "apple_ads", connectionStatus: "not_connected" });
      await db.insert(businessSourceKeys).values({
        companyId: company.a,
        sourceId: device.id,
        publicKeySpki: "-----BEGIN PUBLIC KEY-----\nTEST\n-----END PUBLIC KEY-----",
        fingerprint: randomUUID().replace(/-/g, "").padEnd(64, "0").slice(0, 64),
        state: "pending",
      });
      const res = await post(device.id, "archive");
      expect(res.status, JSON.stringify(res.body)).toBe(204);
      expect((await sourceRow(device.id)).archivedAt?.toISOString()).toBe(clock.toISOString());
      const keys = await db.select().from(businessSourceKeys).where(eq(businessSourceKeys.sourceId, device.id));
      expect(keys).toMatchObject([{ state: "revoked", revokedReason: "source_archived" }]);
      expect((await activities(device.id, "business_finance.source_archived")).at(-1)?.details).toEqual({
        sourceId: device.id,
        service: "apple_ads",
        keysRevoked: 1,
        setupCancelled: false,
      });
      // Archived sources are hidden: a second archive or any other action answers 404.
      expect((await post(device.id, "archive")).status).toBe(404);

      // A connected source must be disconnected first; manual sources cannot be removed.
      const connected = await newSource({ mode: "device_push", service: "apple_ads", connectionStatus: "connected", connectedAt: NOW });
      const refused = await post(connected.id, "archive");
      expect(refused.status).toBe(409);
      expect(refused.body.code).toBe("source_already_connected");
      expect((await sourceRow(connected.id)).archivedAt).toBeNull();
      const manual = await newSource({ mode: "manual", service: "manual_expenses", projectId: null });
      expect((await post(manual.id, "archive")).body.code).toBe("source_wrong_mode");
    });

    it("re-read: checks the day, keeps the earlier day and pulls a server source at once", async () => {
      const source = await connectedSource(FAKE_VALUE);
      const invalid: unknown[] = [
        { from: addDays(AS_OF, 1) },
        { from: addDays(AS_OF, -400) },
        { from: "2026-13-01" },
        { fromDay: "2026-11-01" },
        { from: "2026-11-01", extra: true },
        {},
      ];
      for (const body of invalid) {
        const res = await post(source.id, "resend", body);
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
      expect((await sourceRow(source.id)).resendFrom).toBeNull();
      await db.update(businessDataSources).set({ nextPullAt: new Date(NOW.getTime() + 3_600_000) }).where(eq(businessDataSources.id, source.id));
      const res = await expectNotifiedBeforeWrite(source.id, (row) => `${row.resendFrom}:${row.nextPullAt?.toISOString()}`, () => post(source.id, "resend", { from: addDays(AS_OF, -30) }));
      expect(res.body).toMatchObject({ nextPullAt: NOW.toISOString(), resend: { from: addDays(AS_OF, -30), doneDays: 0, totalDays: 31 } });
      expect((await post(source.id, "resend", { from: addDays(AS_OF, -10) })).body.resend).toEqual({ from: addDays(AS_OF, -30), doneDays: 0, totalDays: 31 });
      expect((await sourceRow(source.id)).resendFrom).toBe(addDays(AS_OF, -30));
      expect((await post(source.id, "resend", { from: addDays(AS_OF, -399) })).status).toBe(200);
      expect((await sourceRow(source.id)).resendFrom).toBe(addDays(AS_OF, -399));
      // Review 2, decision D: the row carries the request's instant (the route's clock), which the returns re-read compares
      // with the rows' read times.
      const requestedAt = clock.toISOString();
      expect((await activities(source.id, "business_finance.resend_requested")).map((row) => row.details)).toEqual([
        { sourceId: source.id, from: addDays(AS_OF, -30), requestedAt },
        { sourceId: source.id, from: addDays(AS_OF, -10), requestedAt },
        { sourceId: source.id, from: addDays(AS_OF, -399), requestedAt },
      ]);

      // A server source still being set up has nothing to read again; manual sources never do.
      const settingUp = await newSource();
      expect((await post(settingUp.id, "connect", { credentials: { value: FAKE_VALUE } })).status).toBe(200);
      expect((await post(settingUp.id, "resend", { from: AS_OF })).body.code).toBe("source_not_connected");
      const manual = await newSource({ mode: "manual", service: "manual_income", projectId: null });
      expect((await post(manual.id, "resend", { from: AS_OF })).body.code).toBe("source_wrong_mode");

      // A device source gets the day back through its status route; its provider keeps 88 days.
      const device = await newSource({ mode: "device_push", service: "apple_ads", connectionStatus: "connected", connectedAt: NOW });
      expect((await post(device.id, "resend", { from: addDays(AS_OF, -88) })).status).toBe(400);
      const deviceRes = await post(device.id, "resend", { from: addDays(AS_OF, -87) });
      expect(deviceRes.status, JSON.stringify(deviceRes.body)).toBe(200);
      expect(deviceRes.body.resend).toEqual({ from: addDays(AS_OF, -87), doneDays: 0, totalDays: 88 });
      expect(await sourceRow(device.id)).toMatchObject({ resendFrom: addDays(AS_OF, -87), nextPullAt: null });
    });
  });

  // -------------------------------------------------------------------------
  // Boundaries
  // -------------------------------------------------------------------------

  describe("company boundary and roles", () => {
    it("answers 404 for another company's source and 403 for another company's path", async () => {
      const foreign = await newSource({}, company.b);
      for (const [method, action, body] of [
        ["get", "secret-options", undefined],
        ["post", "connect", { credentials: { value: FAKE_VALUE } }],
        ["post", "test", {}],
        ["post", "activate", { backfill: "month" }],
        ["post", "pull-now", {}],
        ["post", "disconnect", {}],
        ["post", "resend", { from: AS_OF }],
      ] as const) {
        const res = await call(method, `/sources/${foreign.id}/${action}`, body);
        expect(res.status, action).toBe(404);
        expect(res.body.code, action).toBe("not_found");
        const other = await call(method, `/sources/${foreign.id}/${action}`, body, company.b);
        expect(other.status, action).toBe(403);
      }
      expect((await call("post", "/sources/not-a-source/connect", {})).status).toBe(404);
      const untouched = await sourceRow(foreign.id);
      expect(untouched).toMatchObject({ secretId: null, connectionStatus: "not_connected", resendFrom: null });
      expect(await bindingsOf(foreign.id)).toEqual([]);
    });

    it("refuses people who are not owners and agents before reading the body", async () => {
      const source = await newSource();
      try {
        for (const [who, code] of [["member", "business_finance_owner_required"], ["agent", "business_finance_agent_forbidden"]] as const) {
          actor = actors[who];
          for (const [method, action, body] of [
            ["get", "secret-options", undefined],
            ["post", "connect", { credentials: { value: FAKE_VALUE } }],
            ["post", "connect", { nonsense: true }],
            ["post", "test", {}],
            ["post", "activate", { backfill: "month" }],
            ["post", "pull-now", {}],
            ["post", "disconnect", {}],
            ["post", "resend", { from: AS_OF }],
          ] as const) {
            const res = await call(method, `/sources/${source.id}/${action}`, body);
            expect(res.status, `${who} ${action}`).toBe(403);
            expect(res.body.code, `${who} ${action}`).toBe(code);
          }
        }
      } finally {
        actor = actors.owner;
      }
      expect(await sourceRow(source.id)).toMatchObject({ secretId: null, connectionStatus: "not_connected" });
    });
  });

  // -------------------------------------------------------------------------
  // H3: no value anywhere
  // -------------------------------------------------------------------------

  it("never puts a key value in a response or an activity row", async () => {
    const rows = await db.select({ details: activityLog.details, action: activityLog.action }).from(activityLog);
    const activityText = JSON.stringify(rows);
    for (const value of ALL_VALUES) {
      expect(activityText).not.toContain(value);
      for (const body of bodies) expect(body).not.toContain(value);
    }
    expect(bodies.length).toBeGreaterThan(50);
  });
});
