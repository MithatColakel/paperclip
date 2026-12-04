import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  businessAdKeywordDays,
  businessCampaigns,
  businessCohortCurves,
  businessCohortPredictions,
  businessCohortReturns,
  businessDataSources,
  businessFinanceSettings,
  businessForecastSnapshots,
  businessKeywordFunnelWeeks,
  businessLedgerEntries,
  businessMeasures,
  businessSubscriptionEventDays,
  companies,
  createDb,
  projects,
  type Db,
} from "@paperclipai/db";
import { BUSINESS_LEDGER_CATEGORIES, addDays } from "@paperclipai/shared";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { buildBusinessForecastView } from "../services/business-finance/forecast.js";
import { recordBusinessForecastSnapshots } from "../services/business-finance/forecast-snapshots.js";
import { buildBusinessForecastProposal } from "../services/business-finance/forecast-proposal.js";
import { loadBusinessReturnsData } from "../services/business-finance/returns.js";
import { loadFinanceSettings } from "../services/business-finance/access.js";

// Synthetic data only ("Ornek sirket", made-up ids and amounts): doc/business-finance.md §4.12; plan 2026-12-04 Faz 2.
const NOW = new Date("2026-11-28T05:00:00.000Z"); // 08:00 in Istanbul: the last complete day is 27 Nov
const AS_OF = "2026-11-27";
const C1 = "1500000001";
const KEYWORD = "2200000001";
const support = await getEmbeddedPostgresTestSupport();
const usd = (dollars: number) => `${dollars * 100}.0000000`;

describe.skipIf(!support.supported)("finance 1-year forecast (doc/business-finance.md §4.12)", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  let ids: { company: string; project: string; adapty: string; apple: string; campaign: string };
  let dedupe = 0;

  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("paperclip-business-finance-forecast");
    db = createDb(database.connectionString);
  }, 60_000);
  afterAll(async () => {
    await db?.$client.end();
    await database?.cleanup();
  });

  beforeEach(async () => {
    await db.execute(sql`truncate table companies restart identity cascade`);
    const [company] = await db.insert(companies).values({ name: "Ornek sirket", issuePrefix: "ORN" }).returning();
    const [project] = await db.insert(projects).values({ companyId: company!.id, name: "Ornek uygulama" }).returning();
    await db.insert(businessFinanceSettings).values({ companyId: company!.id, enabledAt: NOW, enabledByUserId: "synthetic-owner" });
    const [adapty, apple] = await db.insert(businessDataSources).values([
      { companyId: company!.id, key: "adapty", name: "Adapty · Ornek", mode: "server_pull", service: "adapty", projectId: project!.id, connectionStatus: "connected" },
      { companyId: company!.id, key: "apple", name: "Apple Ads · Ornek", mode: "device_push", service: "apple_ads", projectId: project!.id, connectionStatus: "connected" },
    ]).returning();
    const [campaign] = await db.insert(businessCampaigns).values({
      companyId: company!.id, sourceId: apple!.id, name: "Korfez", externalId: C1, channel: "apple_ads", projectId: project!.id,
      countries: ["AE"], firstSeenDay: "2026-10-20", lastSeenDay: AS_OF,
    }).returning();
    ids = { company: company!.id, project: project!.id, adapty: adapty!.id, apple: apple!.id, campaign: campaign!.id };

    // 100 $ a day since 20 Oct; Apple counts 300 installs and 400 taps a day.
    const ledger = [];
    const measures = [];
    for (let day = "2026-10-20"; day <= AS_OF; day = addDays(day, 1)) {
      dedupe += 1;
      ledger.push({
        companyId: ids.company, day, direction: BUSINESS_LEDGER_CATEGORIES.ad_spend.direction, category: "ad_spend", entryKind: "source",
        projectId: ids.project, businessCampaignId: ids.campaign, sourceId: ids.apple, amountCents: usd(100), currency: "USD", fxRate: "1",
        usdCents: usd(100), dedupeKey: `test:l:${dedupe}`, writerKind: "device",
      });
      for (const [metric, value] of [["ad_installs", 300], ["ad_taps", 400]] as const) {
        dedupe += 1;
        measures.push({
          companyId: ids.company, day, metric, unit: "count", value: String(value), projectId: ids.project, businessCampaignId: ids.campaign,
          sourceId: ids.apple, dedupeKey: `test:m:${dedupe}`,
        });
      }
    }
    // The campaign's funnel: 40 trials a day, 2 ending with a billing issue.
    for (let day = "2026-11-01"; day <= AS_OF; day = addDays(day, 1)) {
      for (const [metric, value] of [["trials_started_by_install", 40], ["trial_billing_exits_by_install", 2]] as const) {
        dedupe += 1;
        measures.push({
          companyId: ids.company, day, metric, unit: "count", value: String(value), projectId: ids.project, businessCampaignId: ids.campaign,
          sourceId: ids.adapty, dedupeKey: `test:m:${dedupe}`,
        });
      }
    }
    await db.insert(businessLedgerEntries).values(ledger);
    await db.insert(businessMeasures).values(measures);

    // Cohorts: 15 $ at 7 days and 40 $ at 30 days per 100 $ day; 100 Adapty installs and 5 payers a day (40 cents an install).
    const cohorts = [];
    for (let day = "2026-10-20"; day <= addDays(AS_OF, -7); day = addDays(day, 1)) {
      for (const [age, dollars, payers] of [[7, 15, 3], [30, 40, 5]] as const) {
        if (addDays(day, age) > AS_OF) continue;
        dedupe += 1;
        cohorts.push({
          companyId: ids.company, sourceId: ids.adapty, projectId: ids.project, scope: "campaign", businessCampaignId: ids.campaign,
          installDay: day, ageDays: age, grossCents: usd(dollars * 2), proceedsCents: usd(dollars), netCents: usd(dollars),
          installs: 100, paidSubscribers: payers, measuredAt: NOW, dedupeKey: `test:c:${dedupe}`,
        });
      }
    }
    await db.insert(businessCohortReturns).values(cohorts);

    // Curves of the app and of AE: four old cohorts with a year (k30 = 3, k7 = 8), two recent ones; 40 cents an install at 30.
    const curves = [];
    for (const [kind, value] of [["all", ""], ["country", "AE"]] as const) {
      const months: Array<[string, Record<number, number>]> = [
        ["2025-01-01", { 7: 1500, 30: 4000, 365: 12000 }], ["2025-02-01", { 7: 1500, 30: 4000, 365: 10800 }],
        ["2025-03-01", { 7: 1500, 30: 4000, 365: 13200 }], ["2025-04-01", { 7: 1500, 30: 4000, 365: 12000 }],
        ["2026-09-01", { 7: 1500, 30: 4000 }], ["2026-10-01", { 7: 1600, 30: 4200 }],
      ];
      for (const [start, ages] of months) {
        for (const [age, dollars] of Object.entries(ages)) {
          curves.push({
            companyId: ids.company, sourceId: ids.adapty, projectId: ids.project, segmentKind: kind, segmentValue: value, cohortUnit: "month",
            cohortStart: start, ageDays: Number(age), grossCents: usd(dollars * 2), proceedsCents: usd(dollars), netCents: usd(dollars),
            installs: 10_000, paidSubscribers: 200, measuredAt: NOW,
          });
        }
      }
    }
    // The keyword's weekly cohorts: 60 cents an install at 30 days, 20 at 7.
    for (const week of ["2026-10-05", "2026-10-12"]) {
      for (const [age, dollars] of [[7, 60], [30, 180]] as const) {
        curves.push({
          companyId: ids.company, sourceId: ids.adapty, projectId: ids.project, segmentKind: "keyword", segmentValue: KEYWORD, cohortUnit: "week",
          cohortStart: week, ageDays: age, grossCents: usd(dollars * 2), proceedsCents: usd(dollars), netCents: usd(dollars),
          installs: 300, paidSubscribers: 6, measuredAt: NOW,
        });
      }
    }
    await db.insert(businessCohortCurves).values(curves);
    await db.insert(businessCohortPredictions).values({
      companyId: ids.company, sourceId: ids.adapty, projectId: ids.project, segmentKind: "country", segmentValue: "AE", cohortUnit: "month",
      cohortStart: "2026-09-01", horizonMonths: 12, measuredWeek: "2026-11-23", grossCents: usd(20000), proceedsCents: usd(11000),
      netCents: usd(10000), measuredAt: NOW,
    });
    for (const week of ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"]) {
      await db.insert(businessKeywordFunnelWeeks).values([
        { companyId: ids.company, sourceId: ids.adapty, projectId: ids.project, weekStart: week, keyword: "total", installs: 500, trials: 60, paid: 10, trialBillingExits: 6, trialGraceExits: 1, measuredAt: NOW },
        { companyId: ids.company, sourceId: ids.adapty, projectId: ids.project, weekStart: week, keyword: "none", installs: 300, trials: 30, paid: 5, trialBillingExits: 3, trialGraceExits: 0, measuredAt: NOW },
        { companyId: ids.company, sourceId: ids.adapty, projectId: ids.project, weekStart: week, keyword: KEYWORD, installs: 200, trials: 30, paid: 5, trialBillingExits: 3, trialGraceExits: 1, measuredAt: NOW },
      ]);
    }
    // Apple's keyword rows over the same four install weeks (26 Oct – 22 Nov): 20 $, 30 installs and 40 taps a day.
    for (let day = "2026-10-26"; day <= "2026-11-22"; day = addDays(day, 1)) {
      dedupe += 1;
      await db.insert(businessAdKeywordDays).values({
        companyId: ids.company, sourceId: ids.apple, businessCampaignId: ids.campaign, day, adGroupExternalId: "9000000001",
        keywordExternalId: KEYWORD, keyword: "vpn", spendCents: usd(20), currency: "USD", taps: 40, installs: 30, dedupeKey: `test:k:${dedupe}`,
      });
    }
    await db.insert(businessSubscriptionEventDays).values([
      { companyId: ids.company, sourceId: ids.adapty, projectId: ids.project, day: "2026-11-20", event: "billing_issue", dimension: "campaign", value: C1, count: 3, measuredAt: NOW },
      { companyId: ids.company, sourceId: ids.adapty, projectId: ids.project, day: "2026-11-20", event: "billing_issue", dimension: "campaign", value: "total", count: 5, measuredAt: NOW },
      { companyId: ids.company, sourceId: ids.adapty, projectId: ids.project, day: "2026-11-20", event: "grace_period", dimension: "campaign", value: "total", count: 2, measuredAt: NOW },
    ]);
  });

  it("forecasts each campaign from its 30-day return with its country's multipliers, and reads the keywords and billing", async () => {
    const settings = await loadFinanceSettings(db, ids.company);
    const view = await buildBusinessForecastView(db, { companyId: ids.company, settings, month: "2026-11", now: NOW });
    expect(view).toMatchObject({ month: "2026-11", asOfDay: AS_OF, basis: "net", settings: { targetRatio: "1.3000", keepPercent: 70, stopPercent: 30 } });

    // The product's models: the app's and AE's, k(30) = 3 on the four old cohorts, Adapty's 12-month ratio 2.5 for AE.
    expect(view.products).toHaveLength(1);
    expect(view.products[0]).toMatchObject({ projectId: ids.project, name: "Ornek uygulama" });
    expect(view.products[0]!.app!.multipliers[30]).toBe("3.0000");
    expect(view.products[0]!.countries.map((model) => [model.segment, model.multipliers[30], model.adaptyK30])).toEqual([["AE", "3.0000", "2.5000"]]);

    // The campaign: 0.40 at 30 days over 9 install days (900 Adapty installs, 45 payers), AE's model and prior.
    const [campaign] = view.campaigns;
    expect(campaign).toMatchObject({ campaignId: ids.campaign, name: "Korfez", countries: ["AE"], spend30Cents: usd(3000), installs30: 9000, taps30: 12000 });
    const forecast = campaign!.forecast!;
    expect(forecast).toMatchObject({ basis: "d30", modelSegment: "AE", priorSegment: "AE", roas30: "0.4000", roas7: "0.1500" });
    expect(forecast.sample).toEqual({ installDays: 9, installs: 900, paidSubscribers: 45 });
    // 45 payers weigh 45 ÷ 65 against AE's 40.67 cents an install (0.4067 here): 0.4021, times 3.
    expect(forecast.roas30Adjusted).toBe("0.4021");
    expect(Number(forecast.roas365.expected)).toBeGreaterThan(1.1);
    expect(Number(forecast.roas365.expected)).toBeLessThan(1.3);
    expect(forecast.costPerInstallCents).toBe("33.3333333");
    expect(["keep", "improve"]).toContain(forecast.decision);
    expect(campaign!.billing).toEqual({ trials: 1080, trialBillingExits: 54, trialGraceExits: 0, graceEntries: 0, billingIssueEntries: 3 });
    expect(view.billing).toEqual({ graceEntries: 2, billingIssueEntries: 5, trialBillingExits: 54, trials: 1080 });

    // The keyword: Adapty's four weeks, its value per install, and Apple's spend of the same weeks.
    expect(view.keywordTotals).toEqual({ installs: 2000, withoutKeyword: 1200, weeks: 4 });
    expect(view.keywords).toHaveLength(1);
    const keyword = view.keywords[0]!;
    expect(keyword).toMatchObject({
      keywordId: KEYWORD, keyword: "vpn", campaignId: ids.campaign, installs: 800, trials: 120, paid: 20, trialBillingExits: 12,
      value7PerInstallCents: "20.0000000", value30PerInstallCents: "60.0000000",
      spendCents: usd(560), adInstalls: 840, costPerInstallCents: "66.6666666",
    });
    // 60 cents an Adapty install at 30 days (12 payers weigh 12 ÷ 32 against the app's 40.67), × 3, × 800 ÷ 840 Adapty
    // installs per Apple install: 136.90 cents a year per Apple install against 66.67.
    expect(keyword.forecast).toMatchObject({ basis: "d30", modelSegment: "all", valuePerInstall365Cents: "136.9047618", roas365: { expected: "2.0536" } });
    expect(keyword.value365PerInstallCents).toBe(keyword.forecast!.valuePerInstall365Cents);
    expect(keyword.ceilingCpiCents).toBe(keyword.forecast!.ceilingCpiCents);

    // "Reklam kârı": November's spend (100 $ a day, 27 days) at the campaign's 1-year return.
    expect(view.adProfit).toMatchObject({ spendCents: usd(2700), coveredPercent: 100 });
    expect(Number(view.adProfit.roas365)).toBe(Number(forecast.roas365.expected));
  });

  it("puts the forecast on Getiri's ad row, and keeps one snapshot a week: the week's last claim", async () => {
    const settings = await loadFinanceSettings(db, ids.company);
    const data = await loadBusinessReturnsData(db, { companyId: ids.company, settings, month: "2026-11", now: NOW, forecasts: true });
    const row = data.rows.find((entry) => entry.id === ids.campaign)!;
    expect(row.forecast).toMatchObject({ basis: "d30", modelSegment: "AE" });

    expect(await recordBusinessForecastSnapshots(db, { companyId: ids.company, projectId: ids.project, asOfDay: AS_OF, now: NOW })).toBe(1);
    // A pull's first claims see only part of the insight rows (2026-12-04): a later claim of the same week replaces the
    // week's row with its own forecast instead of keeping the first one.
    await db.update(businessForecastSnapshots).set({ roas365Expected: "9.9999", decision: "grow" }).where(eq(businessForecastSnapshots.companyId, ids.company));
    expect(await recordBusinessForecastSnapshots(db, { companyId: ids.company, projectId: ids.project, asOfDay: AS_OF, now: NOW })).toBe(1);
    const snapshots = await db.select().from(businessForecastSnapshots).where(eq(businessForecastSnapshots.companyId, ids.company));
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]).toMatchObject({ businessCampaignId: ids.campaign, measuredWeek: "2026-11-23", asOfDay: AS_OF, basis: "d30", roas30: "0.4000", spend30Cents: usd(3000) });
    expect(snapshots[0]!.roas365Expected).toBe(row.forecast!.roas365.expected);
    // The forecast page lists the kept weeks with the campaign.
    const view = await buildBusinessForecastView(db, { companyId: ids.company, settings, month: "2026-11", now: NOW });
    expect(view.campaigns[0]!.history).toEqual([
      { week: "2026-11-23", roas30: "0.4000", roas365: row.forecast!.roas365.expected, probabilityProfit: row.forecast!.probabilityProfit, decision: row.forecast!.decision },
    ]);
  });

  it("gives a proposed campaign its country's outlook, with the country's cost of an install and a test budget", async () => {
    const settings = await loadFinanceSettings(db, ids.company);
    const proposal = await buildBusinessForecastProposal(db, { companyId: ids.company, settings, now: NOW, projectId: ids.project, country: "AE" });
    // AE's campaigns of the last 30 days: 3 000 $ for 9 000 installs.
    expect(proposal).toMatchObject({ projectId: ids.project, country: "AE", cpiCents: "33.3333333", cpiSource: "country_campaigns", spendCents: "100000.0000000" });
    expect(proposal.forecast).toMatchObject({ basis: "prior", modelSegment: "AE", priorSegment: "AE", decision: "early", confidence: "low" });
    // AE's 40.67 cents per Adapty install; Adapty sees 1 of every 3 Apple installs there (100 vs 300 a day): 13.56 cents per
    // Apple install against 33.33, 0.4067 at 30 days: the running campaign's level, not three times it.
    expect(proposal.forecast!.roas30Adjusted).toBe("0.4067");
    expect(proposal.test).toEqual({ installs: 300, budgetCents: "9999.9999900", minRoas7: "0.1250" });
    // A given cost of an install, in a country without a model: the app's model, the given CPI.
    const given = await buildBusinessForecastProposal(db, { companyId: ids.company, settings, now: NOW, projectId: ids.project, country: "QA", cpiCents: "120.0000000", spendCents: "50000.0000000" });
    expect(given).toMatchObject({ country: "QA", cpiCents: "120.0000000", cpiSource: "given" });
    expect(given.forecast).toMatchObject({ basis: "prior", modelSegment: "all" });
  });

  it("forecasts nothing without the product's curves, and Getiri's row then carries no forecast", async () => {
    await db.delete(businessCohortCurves).where(eq(businessCohortCurves.companyId, ids.company));
    const settings = await loadFinanceSettings(db, ids.company);
    const view = await buildBusinessForecastView(db, { companyId: ids.company, settings, month: "2026-11", now: NOW });
    expect(view.products[0]!.app).toBeNull();
    expect(view.campaigns[0]!.forecast).toBeNull();
    expect(view.adProfit.coveredPercent).toBe(0);
    const data = await loadBusinessReturnsData(db, { companyId: ids.company, settings, month: "2026-11", now: NOW, forecasts: true });
    expect("forecast" in data.rows.find((entry) => entry.id === ids.campaign)!).toBe(false);
  });
});
