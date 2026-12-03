/**
 * Fork (finance campaign panel, owner 2026-12-03): the device batch's Apple Ads keyword rows (`keywordRows` of
 * `POST /device/ingest`) into `business_ad_keyword_days`, inside the batch's transaction, after the campaign rows
 * (so every campaign a keyword row names exists). Authoritative for the window like the campaign rows: the source's
 * keyword rows of the window's days are replaced. A batch without the field leaves them alone (older kits).
 *
 * Refusals (422 `ingest_rows_invalid`, list `keywordRows`, nothing written): a day outside the window, a repeated
 * (day, keyword, country), more rows than the device limit. A row of a campaign the source does not know is left out
 * (the kit always names its campaigns in `rows` or `campaigns`). Nothing here is money of the books.
 */
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { businessAdKeywordDays, businessCampaigns } from "@paperclipai/db";
import { BUSINESS_INGEST_LIMITS, majorToCents, type BusinessDeviceIngestBody } from "@paperclipai/shared";
import { InvalidRows } from "./ingest-plan.js";
import type { BusinessIngestDb } from "./ingest.js";

type KeywordRow = NonNullable<BusinessDeviceIngestBody["keywordRows"]>[number];

const CHUNK = 500;

/** Rows checked before anything is written (the batch writer throws the same way for its rows). */
export function validateDeviceKeywordRows(rows: readonly KeywordRow[], window: { from: string; to: string }): void {
  const invalid = new InvalidRows();
  if (rows.length > BUSINESS_INGEST_LIMITS.deviceRows) {
    invalid.add("keywordRows", null, "too_many_rows");
    invalid.throwIfAny();
  }
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    if (row.day < window.from || row.day > window.to) {
      invalid.add("keywordRows", index, "day_outside_window");
      return;
    }
    const key = `${row.day}|${row.keywordId}|${row.country ?? "-"}`;
    if (seen.has(key)) {
      invalid.add("keywordRows", index, "duplicate_row");
      return;
    }
    seen.add(key);
  });
  invalid.throwIfAny();
}

/** Replaces the source's keyword rows of the window's days with the batch's; returns how many were written. */
export async function writeDeviceKeywordRows(
  tx: BusinessIngestDb,
  input: {
    companyId: string;
    sourceId: string;
    window: { from: string; to: string };
    currency: string;
    batchKey: string;
    rows: readonly KeywordRow[];
    now: Date;
  },
): Promise<{ written: number; skipped: number }> {
  const { companyId, sourceId, window, now } = input;
  const externalIds = [...new Set(input.rows.map((row) => row.campaignId))];
  const campaigns = externalIds.length === 0
    ? []
    : await tx
      .select({ id: businessCampaigns.id, externalId: businessCampaigns.externalId })
      .from(businessCampaigns)
      .where(and(eq(businessCampaigns.companyId, companyId), eq(businessCampaigns.sourceId, sourceId), inArray(businessCampaigns.externalId, externalIds)));
  const campaignOf = new Map(campaigns.map((campaign) => [campaign.externalId, campaign.id]));

  await tx
    .delete(businessAdKeywordDays)
    .where(
      and(
        eq(businessAdKeywordDays.companyId, companyId),
        eq(businessAdKeywordDays.sourceId, sourceId),
        gte(businessAdKeywordDays.day, window.from),
        lte(businessAdKeywordDays.day, window.to),
      ),
    );

  let skipped = 0;
  const values: Array<typeof businessAdKeywordDays.$inferInsert> = [];
  for (const row of input.rows) {
    const businessCampaignId = campaignOf.get(row.campaignId);
    if (!businessCampaignId) {
      skipped += 1;
      continue;
    }
    values.push({
      companyId,
      sourceId,
      businessCampaignId,
      day: row.day,
      country: row.country ?? null,
      adGroupExternalId: row.adGroupId,
      adGroupName: row.adGroupName ?? null,
      keywordExternalId: row.keywordId,
      keyword: row.keyword,
      matchType: row.matchType ?? null,
      spendCents: majorToCents(row.spend),
      currency: input.currency,
      impressions: row.impressions ?? null,
      taps: row.taps,
      installs: row.installs,
      tapInstalls: row.tapInstalls ?? null,
      dedupeKey: `src:${sourceId}:k:${row.day}:${row.keywordId}:${row.country ?? "-"}`,
      batchKey: input.batchKey,
      createdAt: now,
      updatedAt: now,
    });
  }
  for (let index = 0; index < values.length; index += CHUNK) {
    await tx.insert(businessAdKeywordDays).values(values.slice(index, index + CHUNK));
  }
  return { written: values.length, skipped };
}
