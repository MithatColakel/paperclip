import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { activityLog, businessDataSources, businessFinanceSettings, companies, createDb } from "@paperclipai/db";
import { logger } from "../middleware/logger.js";
import { companyService } from "../services/companies.js";
import {
  disableBusinessFinance,
  enableBusinessFinance,
  enableBusinessFinanceByDefault,
} from "../services/business-finance/settings.js";
import {
  getEmbeddedPostgresTestSupport,
  startEmbeddedPostgresTestDatabase,
} from "./helpers/embedded-postgres.js";

/**
 * Fork (finance), owner 2026-11-30 ("Finansı her şirkette otomatik açık yap"): Finance starts on in every new
 * company. `companyService.create` (the board's new company and new-company imports) calls
 * `enableBusinessFinanceByDefault`; the system's switch acts only on a company without a settings row, so the
 * owner's own choice (on or off) stays, and a failure never fails the company creation and logs codes only.
 */

const embeddedPostgresSupport = await getEmbeddedPostgresTestSupport();
const describeEmbeddedPostgres = embeddedPostgresSupport.supported ? describe : describe.skip;

if (!embeddedPostgresSupport.supported) {
  console.warn(
    `Skipping embedded Postgres finance default-on tests on this host: ${embeddedPostgresSupport.reason ?? "unsupported environment"}`,
  );
}

const NOW = new Date("2026-11-30T09:00:00.000Z");

describeEmbeddedPostgres("Finance on by default in new companies (postgres)", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("paperclip-finance-default-on-");
    db = createDb(tempDb.connectionString);
  }, 60_000);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await db?.$client.end();
    await tempDb?.cleanup();
  });

  async function insertCompany(): Promise<string> {
    const id = randomUUID();
    await db.insert(companies).values({ id, name: "Örnek şirket", issuePrefix: `D${id.replace(/-/g, "").slice(0, 6).toUpperCase()}` });
    return id;
  }

  const settingsOf = (companyId: string) =>
    db
      .select()
      .from(businessFinanceSettings)
      .where(eq(businessFinanceSettings.companyId, companyId))
      .then((rows) => rows[0] ?? null);

  const sourcesOf = (companyId: string) =>
    db
      .select({
        service: businessDataSources.service,
        mode: businessDataSources.mode,
        connectionStatus: businessDataSources.connectionStatus,
        createdByUserId: businessDataSources.createdByUserId,
      })
      .from(businessDataSources)
      .where(eq(businessDataSources.companyId, companyId));

  const enabledActivity = (companyId: string) =>
    db
      .select({ actorType: activityLog.actorType, actorId: activityLog.actorId, details: activityLog.details })
      .from(activityLog)
      .where(and(eq(activityLog.companyId, companyId), eq(activityLog.action, "business_finance.enabled")));

  it("switches Finance on for a company made through companyService.create", async () => {
    const created = await companyService(db).create({ name: "Varsayılan açık örnek" });

    const settings = await settingsOf(created.id);
    expect(settings?.enabledAt).toBeInstanceOf(Date);
    expect(settings?.enabledByUserId).toBeNull();
    const sources = await sourcesOf(created.id);
    expect(sources.map((source) => `${source.service}:${source.mode}`).sort()).toEqual([
      "manual_expenses:manual",
      "manual_income:manual",
      "paperclip_costs:internal",
    ]);
    expect(sources.every((source) => source.connectionStatus === "connected" && source.createdByUserId === null)).toBe(true);
    expect(await enabledActivity(created.id)).toEqual([{ actorType: "system", actorId: "system", details: { defaultOn: true } }]);
  });

  it("leaves a company that already has a settings row as the owner set it", async () => {
    const switchedOff = await insertCompany();
    await enableBusinessFinance(db, { companyId: switchedOff, userId: "u-owner", now: NOW });
    await disableBusinessFinance(db, { companyId: switchedOff, userId: "u-owner", now: NOW });

    expect(await enableBusinessFinanceByDefault(db, { companyId: switchedOff, now: NOW })).toBe("left_as_is");
    expect((await settingsOf(switchedOff))?.enabledAt).toBeNull();
    expect(await enabledActivity(switchedOff)).toEqual([{ actorType: "user", actorId: "u-owner", details: {} }]);
    expect(await sourcesOf(switchedOff)).toHaveLength(3);
  });

  it("switches on once: a second call writes nothing", async () => {
    const fresh = await insertCompany();
    expect(await enableBusinessFinanceByDefault(db, { companyId: fresh, now: NOW })).toBe("switched_on");
    expect(await enableBusinessFinanceByDefault(db, { companyId: fresh, now: NOW })).toBe("left_as_is");
    expect((await settingsOf(fresh))?.enabledAt?.toISOString()).toBe(NOW.toISOString());
    expect(await enabledActivity(fresh)).toHaveLength(1);
    expect(await sourcesOf(fresh)).toHaveLength(3);
  });

  it("never throws: a failure is logged with its safe codes only and leaves no row", async () => {
    const warn = vi.spyOn(logger, "warn");
    const missing = randomUUID();

    expect(await enableBusinessFinanceByDefault(db, { companyId: missing, now: NOW })).toBe("failed");

    expect(await settingsOf(missing)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    const [fields, message] = warn.mock.calls[0] as unknown as [Record<string, unknown>, string];
    expect(fields).toEqual({ companyId: missing, pgCode: "23503" });
    expect(message).toContain("Finance could not be switched on");
  });
});
