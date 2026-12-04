import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { and, eq, like } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  activityLog,
  agents,
  businessDataSources,
  businessFinanceSettings,
  companies,
  createDb,
  projects,
} from "@paperclipai/db";
import type { BusinessFinanceSettings } from "@paperclipai/shared";
import { errorHandler } from "../middleware/index.js";
import { businessFinanceRoutes } from "../routes/business-finance.js";
import { DELIVERY_QUEUES, subscribeDeliveryWork } from "../services/delivery-work-notifications.js";
import { nextDailyPullAt } from "../services/business-finance/pull-schedule.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance): the module switch and its settings (doc/business-finance.md §6.2.2–§6.2.3, §8.6, §12.1).
 * Settings validation answers the 422 codes, the first PUT creates the row, enable is idempotent and creates
 * the default sources, the switches and a time-zone change wake the pull queue, and activity rows carry field
 * names only (no amounts, names or secrets).
 */

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance settings tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

// 2026-11-28 12:00 in Istanbul.
const NOW = new Date("2026-11-28T09:00:00.000Z");

describeEmbeddedPostgres("finance settings, enable and disable (routes + postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let wakes = 0;
  let unsubscribe: (() => void) | null = null;

  const company = { a: randomUUID(), b: randomUUID() };
  const ownerId = `u-${randomUUID()}`;
  const agent = { active: randomUUID(), terminated: randomUUID(), otherCompany: randomUUID() };
  const project = randomUUID();
  const source = { scheduled: randomUUID(), due: randomUUID(), retrying: randomUUID() };
  const owner = {
    type: "board",
    source: "session",
    userId: ownerId,
    companyIds: [company.a],
    memberships: [{ companyId: company.a, membershipRole: "owner", status: "active" }],
    isInstanceAdmin: false,
  };

  function app() {
    const testApp = express();
    testApp.use(express.json());
    testApp.use((req, _res, next) => {
      (req as any).actor = owner;
      next();
    });
    testApp.use("/api", businessFinanceRoutes(db, { now: () => NOW }));
    testApp.use(errorHandler);
    return testApp;
  }
  const base = () => `/api/companies/${company.a}/business-finance`;

  async function financeActivity() {
    return db
      .select({ action: activityLog.action, entityType: activityLog.entityType, entityId: activityLog.entityId, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, company.a), like(activityLog.action, "business_finance.%")));
  }

  async function settingsRow() {
    return db
      .select()
      .from(businessFinanceSettings)
      .where(eq(businessFinanceSettings.companyId, company.a))
      .then((rows) => rows[0] ?? null);
  }

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-settings-");
    db = createDb(tempDb.connectionString);
    unsubscribe = subscribeDeliveryWork(db, DELIVERY_QUEUES.businessFinancePulls, () => {
      wakes += 1;
    });
    const prefix = (id: string) => `S${id.replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    await db.insert(companies).values([
      { id: company.a, name: "Örnek şirket", issuePrefix: prefix(company.a) },
      { id: company.b, name: "Başka örnek şirket", issuePrefix: prefix(company.b) },
    ]);
    await db.insert(agents).values([
      { id: agent.active, companyId: company.a, name: "Büyüme analisti", role: "analyst", status: "idle" },
      { id: agent.terminated, companyId: company.a, name: "Eski ajan", role: "analyst", status: "terminated" },
      { id: agent.otherCompany, companyId: company.b, name: "Diğer şirketin ajanı", role: "analyst", status: "idle" },
    ]);
    await db.insert(projects).values({ id: project, companyId: company.a, name: "Örnek uygulama A" });
  }, 60_000);

  beforeEach(() => {
    wakes = 0;
  });

  afterAll(async () => {
    unsubscribe?.();
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  it("reads the defaults before any settings row exists", async () => {
    const res = await request(app()).get(`${base()}/settings`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    const body = res.body as BusinessFinanceSettings;
    expect(body).toMatchObject({
      companyId: company.a,
      enabledAt: null,
      reportingCurrency: "USD",
      timeZone: "Europe/Istanbul",
      incomeBasis: "net",
      verdictDays: 60,
      verdictProfitableMin: "1.0000",
      verdictBorderlineMin: "0.8000",
      earlySpendMinCents: "20000.0000000",
      budgetWarnPercent: 80,
      agentReaderIds: [],
      createdAt: null,
      setup: { areas: false, sourcesConnected: 0, sourcesTotal: 0, sourcesWaiting: 0, budget: false, target: false },
      agentReaders: [],
    });
  });

  it("answers the settings validation codes and creates no row for a refused request", async () => {
    const cases: Array<[Record<string, unknown>, number, string | undefined]> = [
      [{ reportingCurrency: "EUR" }, 422, "reporting_currency_fixed"],
      [{ timeZone: "Mars/Olympus_Mons" }, 422, "invalid_time_zone"],
      [{ verdictBorderlineMin: "1.5000" }, 422, "thresholds_invalid"],
      [{ verdictProfitableMin: "0.5" }, 422, "thresholds_invalid"],
      [{ verdictProfitableMin: "1.2", verdictBorderlineMin: "1.2" }, 422, "thresholds_invalid"],
      // Plan 2026-12-04 Faz 2 (K2, K8): the 1-year target 1.00–10.00, the stop probability below the keep one.
      [{ forecastTargetRatio: "0.9000" }, 422, "forecast_thresholds_invalid"],
      [{ forecastTargetRatio: "12" }, 422, "forecast_thresholds_invalid"],
      [{ forecastKeepPercent: 40, forecastStopPercent: 40 }, 422, "forecast_thresholds_invalid"],
      [{ forecastStopPercent: 75 }, 422, "forecast_thresholds_invalid"],
      [{ forecastKeepPercent: 100 }, 400, undefined],
      [{ agentReaderIds: [agent.otherCompany] }, 422, "agent_not_in_company"],
      [{ agentReaderIds: [agent.active, agent.terminated] }, 422, "agent_not_in_company"],
      [{ agentReaderIds: [randomUUID()] }, 422, "agent_not_in_company"],
      [{ verdictDays: 31 }, 400, undefined],
      [{ budgetWarnPercent: 0 }, 400, undefined],
      [{ somethingElse: true }, 400, undefined],
    ];
    for (const [body, status, code] of cases) {
      const res = await request(app()).put(`${base()}/settings`).send(body);
      expect(res.status, JSON.stringify({ body, response: res.body })).toBe(status);
      if (code) expect(res.body.code, JSON.stringify(body)).toBe(code);
      else expect(res.body.error).toBe("Validation error");
    }
    expect(await settingsRow()).toBeNull();
    expect(await financeActivity()).toEqual([]);
  });

  it("saves changed fields once, with an activity row that names fields only", async () => {
    const res = await request(app())
      .put(`${base()}/settings`)
      .send({
        reportingCurrency: "usd",
        incomeBasis: "gross",
        earlySpendMinCents: "30000",
        verdictBorderlineMin: "0.9",
        agentReaderIds: [agent.active, agent.active],
        targetConfirmed: true,
      });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as BusinessFinanceSettings;
    expect(body.incomeBasis).toBe("gross");
    expect(body.earlySpendMinCents).toBe("30000.0000000");
    expect(body.verdictBorderlineMin).toBe("0.9000");
    expect(body.agentReaderIds).toEqual([agent.active]);
    expect(body.agentReaders).toEqual([{ id: agent.active, name: "Büyüme analisti", status: "idle" }]);
    expect(body.targetConfirmedAt).toBe(NOW.toISOString());
    expect(body.setup.target).toBe(true);
    expect(body.createdAt).not.toBeNull();

    const rows = await financeActivity();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "business_finance.settings_updated", entityType: "business_finance_settings", entityId: company.a });
    expect(rows[0]!.details).toEqual({
      changed: ["incomeBasis", "verdictBorderlineMin", "earlySpendMinCents", "agentReaderIds", "targetConfirmedAt"],
    });

    // The same values again change nothing: no write, no activity.
    const again = await request(app())
      .put(`${base()}/settings`)
      .send({ incomeBasis: "gross", earlySpendMinCents: "30000.0000000", verdictBorderlineMin: "0.9000", agentReaderIds: [agent.active], targetConfirmed: true });
    expect(again.status).toBe(200);
    expect(await financeActivity()).toHaveLength(1);

    // Plan 2026-12-04 Faz 2 (K2, K8): the 1-year target and the keep / stop probabilities (defaults 1.30, 70, 30).
    expect([body.forecastTargetRatio, body.forecastKeepPercent, body.forecastStopPercent]).toEqual(["1.3000", 70, 30]);
    const forecast = await request(app()).put(`${base()}/settings`).send({ forecastTargetRatio: "1.5", forecastKeepPercent: 75, forecastStopPercent: 25 });
    expect(forecast.status, JSON.stringify(forecast.body)).toBe(200);
    expect([forecast.body.forecastTargetRatio, forecast.body.forecastKeepPercent, forecast.body.forecastStopPercent]).toEqual(["1.5000", 75, 25]);
    expect((await financeActivity())[1]!.details).toEqual({ changed: ["forecastTargetRatio", "forecastKeepPercent", "forecastStopPercent"] });
  });

  it("switches the module on once, creates the default sources and wakes the pull queue", async () => {
    const first = await request(app()).post(`${base()}/enable`).send({});
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.headers["cache-control"]).toBe("no-store");
    expect(first.body.enabledAt).toBe(NOW.toISOString());
    expect(first.body.enabledByUserId).toBe(ownerId);
    expect(wakes).toBe(1);

    const sources = await db
      .select({ key: businessDataSources.key, service: businessDataSources.service, mode: businessDataSources.mode, connectionStatus: businessDataSources.connectionStatus, projectId: businessDataSources.projectId })
      .from(businessDataSources)
      .where(eq(businessDataSources.companyId, company.a));
    expect(sources.sort((a, b) => a.key.localeCompare(b.key))).toEqual([
      { key: "manual-expenses", service: "manual_expenses", mode: "manual", connectionStatus: "connected", projectId: null },
      { key: "manual-income", service: "manual_income", mode: "manual", connectionStatus: "connected", projectId: null },
      { key: "paperclip-costs", service: "paperclip_costs", mode: "internal", connectionStatus: "connected", projectId: null },
    ]);

    // Idempotent: 200, no second set of sources, no second activity row, no second wake.
    const second = await request(app()).post(`${base()}/enable`);
    expect(second.status).toBe(200);
    expect(second.body.enabledAt).toBe(NOW.toISOString());
    expect(wakes).toBe(1);
    expect(await db.select({ id: businessDataSources.id }).from(businessDataSources).where(eq(businessDataSources.companyId, company.a))).toHaveLength(3);
    const enabled = (await financeActivity()).filter((row) => row.action === "business_finance.enabled");
    expect(enabled).toEqual([{ action: "business_finance.enabled", entityType: "business_finance_settings", entityId: company.a, details: {} }]);

    const strict = await request(app()).post(`${base()}/enable`).send({ force: true });
    expect(strict.status).toBe(400);
  });

  it("switches the module off without touching data, once", async () => {
    const res = await request(app()).post(`${base()}/disable`).send({});
    expect(res.status).toBe(200);
    expect(res.body.enabledAt).toBeNull();
    expect(wakes).toBe(1);
    const again = await request(app()).post(`${base()}/disable`).send({});
    expect(again.status).toBe(200);
    expect(wakes).toBe(1);
    expect((await financeActivity()).filter((row) => row.action === "business_finance.disabled")).toHaveLength(1);
    expect(await db.select({ id: businessDataSources.id }).from(businessDataSources).where(eq(businessDataSources.companyId, company.a))).toHaveLength(3);
    // Settings still work while the module is off (Kurulum).
    const read = await request(app()).get(`${base()}/settings`);
    expect(read.status).toBe(200);
    expect(read.body.enabledAt).toBeNull();
  });

  it("moves the waiting daily pulls to a new time zone and wakes the queue before the write", async () => {
    const tomorrowSeven = nextDailyPullAt("Europe/Istanbul", "07:00", NOW);
    const due = new Date(NOW.getTime() - 60_000);
    const retryAt = new Date(NOW.getTime() + 20 * 60_000);
    await db.insert(businessDataSources).values([
      {
        id: source.scheduled,
        companyId: company.a,
        key: "adapty-planli",
        name: "Adapty · planlı",
        mode: "server_pull",
        service: "adapty",
        projectId: project,
        connectionStatus: "connected",
        connectedAt: NOW,
        nextPullAt: tomorrowSeven,
      },
      {
        id: source.due,
        companyId: company.a,
        key: "meta-vadesi-gelen",
        name: "Meta · vadesi gelen",
        mode: "server_pull",
        service: "meta_ads",
        projectId: project,
        connectionStatus: "connected",
        connectedAt: NOW,
        nextPullAt: due,
      },
      {
        id: source.retrying,
        companyId: company.a,
        key: "google-ads-yeniden-deniyor",
        name: "Google Ads · yeniden deniyor",
        mode: "server_pull",
        service: "google_ads",
        projectId: project,
        connectionStatus: "connected",
        connectedAt: NOW,
        nextPullAt: retryAt,
        failureCount: 2,
      },
    ]);
    const res = await request(app()).put(`${base()}/settings`).send({ timeZone: "america/new_york" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.timeZone).toBe("America/New_York");
    expect(wakes).toBe(1);
    const rows = await db
      .select({ id: businessDataSources.id, nextPullAt: businessDataSources.nextPullAt })
      .from(businessDataSources)
      .where(eq(businessDataSources.companyId, company.a));
    const byId = new Map(rows.map((row) => [row.id, row.nextPullAt?.toISOString() ?? null]));
    expect(byId.get(source.scheduled)).toBe(nextDailyPullAt("America/New_York", "07:00", NOW).toISOString());
    expect(byId.get(source.due)).toBe(due.toISOString());
    expect(byId.get(source.retrying)).toBe(retryAt.toISOString());
    const last = (await financeActivity()).filter((row) => row.action === "business_finance.settings_updated").at(-1);
    expect(last?.details).toEqual({ changed: ["timeZone"] });
  });

  it("never puts amounts, names or secrets into finance activity details", async () => {
    const rows = await financeActivity();
    expect(rows.length).toBeGreaterThanOrEqual(4);
    const allowedKeys = new Set(["changed", "sourceId", "service", "projectId"]);
    for (const row of rows) {
      for (const key of Object.keys(row.details ?? {})) expect(allowedKeys.has(key), `${row.action}: ${key}`).toBe(true);
      const text = JSON.stringify(row.details ?? {});
      expect(text, row.action).not.toMatch(/Örnek|Büyüme|analisti|\d{3,}\.\d|Cents"\s*:/);
    }
  });

  it("merges a partial cashSettings into the stored one (phase-3 integration decision 5)", async () => {
    const put = (cashSettings: Record<string, number>) => request(app()).put(`${base()}/settings`).send({ cashSettings });
    const cashChanges = async () => (await financeActivity())
      .filter((row) => row.action === "business_finance.settings_updated" && ((row.details as { changed?: string[] } | null)?.changed ?? []).includes("cashSettings"))
      .length;
    const before = await cashChanges();
    const first = await put({ storePayoutLagDays: 40 });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.cashSettings).toEqual({ storePayoutLagDays: 40 });
    // A body that names only another key keeps the stored one (a replace would reset it to the default).
    const second = await put({ inAppAdsPayoutDay: 15 });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.cashSettings).toEqual({ storePayoutLagDays: 40, inAppAdsPayoutDay: 15 });
    // A named key takes its new value; the others stay.
    const third = await put({ storePayoutLagDays: 34, inAppAdsPayoutMonthsLater: 1 });
    expect(third.body.cashSettings).toEqual({ storePayoutLagDays: 34, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 15 });
    expect(await cashChanges()).toBe(before + 3);
    // Stored values sent again (some of them, or none) change nothing: no write, no activity row.
    expect((await put({ inAppAdsPayoutDay: 15 })).body.cashSettings).toEqual({ storePayoutLagDays: 34, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 15 });
    expect((await put({})).status).toBe(200);
    expect(await cashChanges()).toBe(before + 3);
    const [row] = await db
      .select({ cashSettings: businessFinanceSettings.cashSettings })
      .from(businessFinanceSettings)
      .where(eq(businessFinanceSettings.companyId, company.a));
    expect(row!.cashSettings).toEqual({ storePayoutLagDays: 34, inAppAdsPayoutMonthsLater: 1, inAppAdsPayoutDay: 15 });
  });

  // Fork (finance, owner request 2026-11-30): connecting a source is optional, so Kurulum's sources step waits only on a
  // started connection that does not work yet; a source never connected holds nothing up (doc §6.2.2).
  it("counts a started connection that does not work yet as waiting, never a source left unconnected", async () => {
    const before = (await request(app()).get(`${base()}/settings`)).body as BusinessFinanceSettings;
    const secondProject = randomUUID();
    await db.insert(projects).values({ id: secondProject, companyId: company.a, name: "Örnek uygulama B" });
    await db.insert(businessDataSources).values([
      { companyId: company.a, key: "apple-ads-kuruluyor", name: "Apple Ads · kuruluyor", mode: "device_push", service: "apple_ads", projectId: project, connectionStatus: "setting_up" },
      { companyId: company.a, key: "tiktok-hatali", name: "TikTok · hatalı", mode: "server_pull", service: "tiktok_ads", projectId: project, connectionStatus: "error" },
      { companyId: company.a, key: "adapty-bagli-degil", name: "Adapty · bağlı değil", mode: "server_pull", service: "adapty", projectId: secondProject, connectionStatus: "not_connected" },
    ]);
    const res = await request(app()).get(`${base()}/settings`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const setup = (res.body as BusinessFinanceSettings).setup;
    expect(setup).toMatchObject({
      sourcesConnected: before.setup.sourcesConnected,
      sourcesTotal: before.setup.sourcesTotal + 3,
      sourcesWaiting: before.setup.sourcesWaiting + 2,
    });
    // The manual and internal sources are never counted.
    expect(before.setup).toMatchObject({ sourcesConnected: 3, sourcesTotal: 3, sourcesWaiting: 0 });
  });
});
