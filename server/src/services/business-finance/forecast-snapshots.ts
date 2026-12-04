/**
 * Fork (finance) plan 2026-12-04 Faz 2/4 (doc/business-finance.md §4.12): Paperclip's own forecast of each ad campaign of a
 * product, kept once a week (`business_forecast_snapshots`, the week of the as-of day), so later weeks measure how far it
 * was off (plan §7 item 5, "İsabet takibi"). The pull calls it after each claim of an Adapty source whose insight reads
 * were written; each call replaces the week's rows of the product, so the week keeps the forecast of its last claim. A
 * pull can take several claims and the first ones see only part of the insight rows (2026-12-04: the first claim's
 * snapshot was written before the later claims' cohort curves, and a first-write-wins week kept it). It reads the same
 * numbers as Getiri (`forecast.ts`) and never touches the source, a card or the ledger. Every query filters by
 * `company_id` (H5).
 */
import { and, eq } from "drizzle-orm";
import { businessForecastSnapshots, type Db } from "@paperclipai/db";
import { addDays, businessWeekStart, type BusinessDay } from "@paperclipai/shared";
import { loadFinanceSettings } from "./access.js";
import { businessIncomeBasisOf, loadBusinessCampaignNumbers } from "./campaign-numbers.js";
import { businessForecastCampaignIds, loadBusinessCampaignForecasts, type BusinessCampaignForecastResult } from "./forecast.js";

/**
 * Replace this week's forecast rows of the product with those of its ad campaigns with spend in the last 30 days (one
 * transaction); returns the rows written.
 */
export async function recordBusinessForecastSnapshots(
  db: Db,
  input: { companyId: string; projectId: string; asOfDay: BusinessDay; now: Date },
): Promise<number> {
  const measuredWeek = businessWeekStart(input.asOfDay);
  const settings = await loadFinanceSettings(db, input.companyId);
  const ids = await businessForecastCampaignIds(db, { companyId: input.companyId, from: addDays(input.asOfDay, -29), to: input.asOfDay, projectId: input.projectId });
  const list = ids.length === 0
    ? []
    : [...(await loadBusinessCampaignNumbers(db, { companyId: input.companyId, settings, campaignIds: ids, now: input.now })).campaigns.values()];
  const forecasts = list.length === 0
    ? new Map<string, BusinessCampaignForecastResult>()
    : await loadBusinessCampaignForecasts(db, {
      companyId: input.companyId, settings, asOfDay: input.asOfDay, basis: businessIncomeBasisOf(settings), numbers: list,
    });
  const rows = list.flatMap((entry) => {
    const forecast = forecasts.get(entry.campaignId)?.forecast;
    if (!forecast) return [];
    return [{
      companyId: input.companyId,
      projectId: entry.projectId,
      businessCampaignId: entry.campaignId,
      measuredWeek,
      asOfDay: input.asOfDay,
      basis: forecast.basis,
      modelSegment: forecast.modelSegment,
      roas7: forecast.roas7,
      roas30: forecast.roas30,
      roas30Adjusted: forecast.roas30Adjusted,
      roas365Expected: forecast.roas365.expected,
      roas365Low: forecast.roas365.low,
      roas365High: forecast.roas365.high,
      probabilityProfit: forecast.probabilityProfit,
      decision: forecast.decision,
      spend30Cents: entry.last30SpendCents,
      measuredAt: input.now,
    }];
  });
  await db.transaction(async (tx) => {
    await tx.delete(businessForecastSnapshots).where(and(
      eq(businessForecastSnapshots.companyId, input.companyId),
      eq(businessForecastSnapshots.projectId, input.projectId),
      eq(businessForecastSnapshots.measuredWeek, measuredWeek),
    ));
    if (rows.length > 0) await tx.insert(businessForecastSnapshots).values(rows).onConflictDoNothing();
  });
  return rows.length;
}
