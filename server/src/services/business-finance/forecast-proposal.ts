/**
 * Fork (finance) plan 2026-12-04 Faz 4 (doc/business-finance.md §4.12; plan §4.12): a new campaign proposal's outlook,
 * `GET /returns/forecast/proposal`. The Marketing Manager proposes a new country, keyword group or budget with the same
 * numbers a running campaign gets: the country's model (else the app's), the country's value per install as the prior
 * (basis `prior`), the expected cost of an install (given, else the country's campaigns' last 30 days, else the product's),
 * the expected 1-year return with its range and probabilities, and a test: 300 installs (§4.5's minimum), then stop when
 * the 7-day return is below what breaking even needs. Read-only; every query filters by `company_id` (H5).
 */
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { businessCampaigns, businessLedgerEntries, businessMeasures, type Db } from "@paperclipai/db";
import {
  BUSINESS_VERDICT_SAMPLE_MINIMUMS,
  addDays,
  asOfDay as financeAsOfDay,
  businessForecast,
  centsToUnits,
  unitsToCents,
  type BusinessCents,
  type BusinessForecastProposalView,
} from "@paperclipai/shared";
import type { BusinessFinanceSettingsRow } from "./access.js";
import { businessIncomeBasisOf } from "./campaign-numbers.js";
import { businessForecastModelsFor, businessForecastSettingsOf, loadBusinessForecastCoverage, loadBusinessForecastModels } from "./forecast.js";
import { financeTimeZone, type FinanceDbExecutor } from "./sources.js";
import { inFinanceReadSnapshot } from "./summary.js";

const DEFAULT_SPEND_CENTS = "100000.0000000";

/** Spend, installs and taps of the last 30 days of the product's ad campaigns (one country's when named). */
async function recentCost(
  executor: FinanceDbExecutor,
  input: { companyId: string; projectId: string; country: string | null; from: string; to: string },
): Promise<{ spend: bigint; installs: number; taps: number }> {
  const campaigns = await executor
    .select({ id: businessCampaigns.id })
    .from(businessCampaigns)
    .where(and(
      eq(businessCampaigns.companyId, input.companyId),
      eq(businessCampaigns.projectId, input.projectId),
      eq(businessCampaigns.kind, "ad_campaign"),
      input.country === null ? undefined : sql`${businessCampaigns.countries} @> ${JSON.stringify([input.country])}::jsonb`,
    ));
  const ids = campaigns.map((row) => row.id);
  if (ids.length === 0) return { spend: 0n, installs: 0, taps: 0 };
  const [spent] = await executor
    .select({ spend: sql<string>`coalesce(sum(${businessLedgerEntries.usdCents}), 0)::text` })
    .from(businessLedgerEntries)
    .where(and(
      eq(businessLedgerEntries.companyId, input.companyId),
      eq(businessLedgerEntries.category, "ad_spend"),
      isNull(businessLedgerEntries.voidedAt),
      inArray(businessLedgerEntries.businessCampaignId, ids),
      gte(businessLedgerEntries.day, input.from),
      lte(businessLedgerEntries.day, input.to),
    ));
  const counts = await executor
    .select({ metric: businessMeasures.metric, value: sql<string>`sum(${businessMeasures.value})::text` })
    .from(businessMeasures)
    .where(and(
      eq(businessMeasures.companyId, input.companyId),
      inArray(businessMeasures.businessCampaignId, ids),
      inArray(businessMeasures.metric, ["ad_installs", "ad_taps"]),
      gte(businessMeasures.day, input.from),
      lte(businessMeasures.day, input.to),
    ))
    .groupBy(businessMeasures.metric);
  const count = (metric: string) => Math.round(Number(counts.find((row) => row.metric === metric)?.value ?? 0));
  return { spend: centsToUnits(spent?.spend ?? "0"), installs: count("ad_installs"), taps: count("ad_taps") };
}

async function loadProposal(
  executor: FinanceDbExecutor,
  input: { companyId: string; settings: BusinessFinanceSettingsRow | null; now: Date; projectId: string; country: string | null; cpiCents?: BusinessCents; spendCents?: BusinessCents },
): Promise<BusinessForecastProposalView> {
  const asOf = financeAsOfDay(input.now, financeTimeZone(input.settings));
  const basis = businessIncomeBasisOf(input.settings);
  const settings = businessForecastSettingsOf(input.settings);
  const spendCents = input.spendCents ?? DEFAULT_SPEND_CENTS;
  const window = { companyId: input.companyId, projectId: input.projectId, from: addDays(asOf, -29), to: asOf };
  let cpi: BusinessCents | null = input.cpiCents ?? null;
  let cpiSource: BusinessForecastProposalView["cpiSource"] = cpi === null ? null : "given";
  let tapRate: number | null = null;
  // The country's own campaigns first, then the product's, for the cost of an install and the tap → install rate.
  const scopes: Array<[string | null, "country_campaigns" | "product_campaigns"]> = input.country
    ? [[input.country, "country_campaigns"], [null, "product_campaigns"]]
    : [[null, "product_campaigns"]];
  for (const [country, source] of scopes) {
    const cost = await recentCost(executor, { ...window, country });
    if (cost.installs <= 0) continue;
    if (cpi === null) {
      cpi = unitsToCents(cost.spend / BigInt(cost.installs));
      cpiSource = source;
    }
    if (tapRate === null && cost.taps > 0) tapRate = Math.min(1, cost.installs / cost.taps);
    if (cpi !== null && tapRate !== null) break;
  }
  const models = await loadBusinessForecastModels(executor, { companyId: input.companyId, projectIds: [input.projectId], basis, asOfDay: asOf });
  const { model, prior } = businessForecastModelsFor(models.get(input.projectId), input.country ? [input.country] : []);
  // The prior counts Adapty's installs, a CPI the ad channel's: the country's (else the product's) attribution share.
  const coverage = (input.country
    ? await loadBusinessForecastCoverage(executor, { companyId: input.companyId, projectId: input.projectId, country: input.country, asOfDay: asOf })
    : null) ?? await loadBusinessForecastCoverage(executor, { companyId: input.companyId, projectId: input.projectId, country: null, asOfDay: asOf });
  const installs = cpi !== null && centsToUnits(cpi) > 0n ? Number(centsToUnits(spendCents) / centsToUnits(cpi)) : null;
  const forecast = model === null || installs === null || installs <= 0 ? null : businessForecast({
    model,
    prior,
    d7: null,
    d30: null,
    coverage,
    current: { spendCents, installs, taps: tapRate === null ? null : Math.round(installs / tapRate) },
    ...settings,
  });
  const testInstalls = BUSINESS_VERDICT_SAMPLE_MINIMUMS.installs;
  return {
    projectId: input.projectId,
    country: input.country,
    cpiCents: cpi,
    cpiSource,
    spendCents,
    forecast,
    test: forecast === null ? null : {
      installs: testInstalls,
      budgetCents: cpi === null ? null : unitsToCents(centsToUnits(cpi) * BigInt(testInstalls)),
      minRoas7: forecast.required.d7.breakEven,
    },
  };
}

/** `GET /returns/forecast/proposal` (see the file comment), in one read-only snapshot. */
export function buildBusinessForecastProposal(
  db: Db,
  input: { companyId: string; settings: BusinessFinanceSettingsRow | null; now: Date; projectId: string; country: string | null; cpiCents?: BusinessCents; spendCents?: BusinessCents },
): Promise<BusinessForecastProposalView> {
  return inFinanceReadSnapshot(db, (tx) => loadProposal(tx, input));
}
