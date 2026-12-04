/**
 * Fork (finance) plan 2026-12-04 Faz 2/4 (doc/business-finance.md §4.12): Paperclip's own forecast of each ad campaign of a
 * product, kept once a week (`business_forecast_snapshots`, the week of the as-of day), so later weeks measure how far it
 * was off (plan §7 item 5, "İsabet takibi"). The pull calls it after an Adapty source's insight reads; the first call of a
 * week writes the product's rows, later ones find them and write nothing. It reads the same numbers as Getiri
 * (`forecast.ts`) and never touches the source, a card or the ledger. Every query filters by `company_id` (H5).
 */
import { and, eq, sql } from "drizzle-orm";
import { businessForecastSnapshots, type Db } from "@paperclipai/db";
import { addDays, businessWeekStart, type BusinessDay } from "@paperclipai/shared";
import { loadFinanceSettings } from "./access.js";
import { businessIncomeBasisOf, loadBusinessCampaignNumbers } from "./campaign-numbers.js";
import { businessForecastCampaignIds, loadBusinessCampaignForecasts } from "./forecast.js";

/** Write this week's forecast rows of the product's ad campaigns with spend in the last 30 days; returns the rows written. */
export async function recordBusinessForecastSnapshots(
  db: Db,
  input: { companyId: string; projectId: string; asOfDay: BusinessDay; now: Date },
): Promise<number> {
  const measuredWeek = businessWeekStart(input.asOfDay);
  const [done] = await db
    .select({ rows: sql<number>`count(*)::int` })
    .from(businessForecastSnapshots)
    .where(and(
      eq(businessForecastSnapshots.companyId, input.companyId),
      eq(businessForecastSnapshots.projectId, input.projectId),
      eq(businessForecastSnapshots.measuredWeek, measuredWeek),
    ));
  if ((done?.rows ?? 0) > 0) return 0;
  const settings = await loadFinanceSettings(db, input.companyId);
  const ids = await businessForecastCampaignIds(db, { companyId: input.companyId, from: addDays(input.asOfDay, -29), to: input.asOfDay, projectId: input.projectId });
  if (ids.length === 0) return 0;
  const numbers = await loadBusinessCampaignNumbers(db, { companyId: input.companyId, settings, campaignIds: ids, now: input.now });
  const list = [...numbers.campaigns.values()];
  const forecasts = await loadBusinessCampaignForecasts(db, {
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
  if (rows.length === 0) return 0;
  await db.insert(businessForecastSnapshots).values(rows).onConflictDoNothing();
  return rows.length;
}
