/**
 * Fork (finance campaign panel, owner 2026-12-03): the reads behind the campaign panel of Getiri that the month view
 * does not need: the curve over install days a person picked ("zaman aralığı lazım"), the window's days, and the
 * campaign's Apple Ads keywords ("kelime bazlı o kampanyanın ne kadar başarılı olduğunu").
 *
 * Every read is company-scoped and runs inside the caller's read snapshot. The curve uses the shared rule
 * (`returnCurve` with a `window`), so a picked window counts exactly like the default one: install days with spend that
 * reached each age by the last complete day.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { businessAdKeywordDays, businessCohortReturns, businessLedgerEntries, businessMeasures } from "@paperclipai/db";
import {
  BUSINESS_RETURN_AGES,
  normalizeCents,
  paybackDay,
  returnCurve,
  sumCents,
  type BusinessCohortInput,
  type BusinessDay,
  type BusinessIncomeBasis,
  type BusinessPayback,
  type BusinessReturnCurvePoint,
} from "@paperclipai/shared";
import type { FinanceDbExecutor } from "./sources.js";

export interface CampaignWindow {
  fromDay: BusinessDay;
  throughDay: BusinessDay;
}

function countOf(text: string | null | undefined): number {
  if (text === null || text === undefined) return 0;
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/** The campaign's curve over the window's install days, each age measured by `asOfDay`. */
export async function loadCampaignWindowCurve(
  executor: FinanceDbExecutor,
  input: { companyId: string; campaignId: string; window: CampaignWindow; asOfDay: BusinessDay; basis: BusinessIncomeBasis },
): Promise<{ curve: BusinessReturnCurvePoint[]; incomplete: boolean; payback: BusinessPayback }> {
  const { companyId, campaignId, window } = input;
  if (window.fromDay > window.throughDay) {
    const empty = returnCurve({ cohorts: [], spend: [], asOfDay: input.asOfDay, basis: input.basis, window });
    return { ...empty, payback: paybackDay(empty.curve) };
  }
  const spend = await executor
    .select({ day: businessLedgerEntries.day, usdCents: sql<string>`sum(${businessLedgerEntries.usdCents})::text` })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        eq(businessLedgerEntries.businessCampaignId, campaignId),
        eq(businessLedgerEntries.category, "ad_spend"),
        isNull(businessLedgerEntries.voidedAt),
        gte(businessLedgerEntries.day, window.fromDay),
        lte(businessLedgerEntries.day, window.throughDay),
      ),
    )
    .groupBy(businessLedgerEntries.day);
  const cohortRows = await executor
    .select({
      installDay: businessCohortReturns.installDay,
      ageDays: businessCohortReturns.ageDays,
      netCents: businessCohortReturns.netCents,
      grossCents: businessCohortReturns.grossCents,
    })
    .from(businessCohortReturns)
    .where(
      and(
        eq(businessCohortReturns.companyId, companyId),
        eq(businessCohortReturns.scope, "campaign"),
        eq(businessCohortReturns.businessCampaignId, campaignId),
        gte(businessCohortReturns.installDay, window.fromDay),
        lte(businessCohortReturns.installDay, window.throughDay),
        inArray(businessCohortReturns.ageDays, [...BUSINESS_RETURN_AGES]),
      ),
    );
  const cohorts: BusinessCohortInput[] = cohortRows.map((row) => ({
    installDay: row.installDay,
    ageDays: row.ageDays,
    netCents: row.netCents,
    grossCents: row.grossCents,
  }));
  const result = returnCurve({ cohorts, spend: spend.map((row) => ({ day: row.day, usdCents: row.usdCents })), asOfDay: input.asOfDay, basis: input.basis, window });
  return { ...result, payback: paybackDay(result.curve) };
}

/** The window's days, newest first: the campaign's ad spend (USD cents), taps and installs (Apple's total installs). */
export async function loadCampaignDaily(
  executor: FinanceDbExecutor,
  input: { companyId: string; campaignId: string; window: CampaignWindow },
): Promise<Array<{ day: BusinessDay; spendCents: string; taps: number; installs: number }>> {
  const { companyId, campaignId, window } = input;
  if (window.fromDay > window.throughDay) return [];
  const spendRows = await executor
    .select({ day: businessLedgerEntries.day, cents: sql<string>`sum(${businessLedgerEntries.usdCents})::text` })
    .from(businessLedgerEntries)
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        eq(businessLedgerEntries.businessCampaignId, campaignId),
        eq(businessLedgerEntries.category, "ad_spend"),
        isNull(businessLedgerEntries.voidedAt),
        gte(businessLedgerEntries.day, window.fromDay),
        lte(businessLedgerEntries.day, window.throughDay),
      ),
    )
    .groupBy(businessLedgerEntries.day);
  const measureRows = await executor
    .select({ day: businessMeasures.day, metric: businessMeasures.metric, total: sql<string>`sum(${businessMeasures.value})::text` })
    .from(businessMeasures)
    .where(
      and(
        eq(businessMeasures.companyId, companyId),
        eq(businessMeasures.businessCampaignId, campaignId),
        inArray(businessMeasures.metric, ["ad_taps", "ad_installs"]),
        gte(businessMeasures.day, window.fromDay),
        lte(businessMeasures.day, window.throughDay),
      ),
    )
    .groupBy(businessMeasures.day, businessMeasures.metric);
  const days = new Map<string, { spend: string[]; taps: number; installs: number }>();
  const entryOf = (day: string) => {
    const entry = days.get(day) ?? { spend: [], taps: 0, installs: 0 };
    days.set(day, entry);
    return entry;
  };
  for (const row of spendRows) entryOf(row.day).spend.push(row.cents);
  for (const row of measureRows) {
    const entry = entryOf(row.day);
    if (row.metric === "ad_taps") entry.taps += countOf(row.total);
    else entry.installs += countOf(row.total);
  }
  return [...days.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([day, entry]) => ({ day, spendCents: sumCents(entry.spend), taps: entry.taps, installs: entry.installs }));
}

/** One keyword of the campaign over the window (`GET /returns/campaigns/:id/keywords`). */
export interface CampaignKeywordRow {
  keywordId: string;
  keyword: string;
  matchType: string | null;
  adGroupId: string;
  adGroupName: string | null;
  /** In the report's currency (`currency`). */
  spendCents: string;
  impressions: number | null;
  taps: number;
  installs: number;
  /** Spend ÷ installs and installs ÷ taps; null without installs (or taps). */
  costPerInstallCents: string | null;
  conversionPercent: string | null;
  /** The keyword's share of the window's keyword spend, in percent with one decimal. */
  spendSharePercent: string | null;
  countries: string[];
}

function divCents(cents: string, by: number): string | null {
  if (by <= 0) return null;
  return normalizeCents((Number.parseFloat(cents) / by).toFixed(7));
}

function percent(part: number, whole: number, digits = 1): string | null {
  if (whole <= 0) return null;
  return ((part / whole) * 100).toFixed(digits);
}

/**
 * The campaign's keywords over the window, by spend (then installs, then name). `currencies` lists the report
 * currencies seen (one in practice); `lastDay` is the newest day with a keyword row, null when none arrived yet.
 */
export async function loadCampaignKeywords(
  executor: FinanceDbExecutor,
  input: { companyId: string; campaignId: string; window: CampaignWindow },
): Promise<{ rows: CampaignKeywordRow[]; currencies: string[]; lastDay: BusinessDay | null; firstDay: BusinessDay | null }> {
  const { companyId, campaignId, window } = input;
  const t = businessAdKeywordDays;
  const [span] = await executor
    .select({ first: sql<string | null>`min(${t.day})::text`, last: sql<string | null>`max(${t.day})::text` })
    .from(t)
    .where(and(eq(t.companyId, companyId), eq(t.businessCampaignId, campaignId)));
  if (window.fromDay > window.throughDay) return { rows: [], currencies: [], lastDay: span?.last ?? null, firstDay: span?.first ?? null };
  const rows = await executor
    .select({
      keywordId: t.keywordExternalId,
      keyword: sql<string>`max(${t.keyword})`,
      matchType: sql<string | null>`max(${t.matchType})`,
      adGroupId: sql<string>`max(${t.adGroupExternalId})`,
      adGroupName: sql<string | null>`max(${t.adGroupName})`,
      currency: t.currency,
      spend: sql<string>`sum(${t.spendCents})::text`,
      impressions: sql<string | null>`sum(${t.impressions})::text`,
      taps: sql<string>`sum(${t.taps})::text`,
      installs: sql<string>`sum(${t.installs})::text`,
      countries: sql<string[]>`coalesce(array_agg(distinct ${t.country}) filter (where ${t.country} is not null), '{}')`,
    })
    .from(t)
    .where(and(eq(t.companyId, companyId), eq(t.businessCampaignId, campaignId), gte(t.day, window.fromDay), lte(t.day, window.throughDay)))
    .groupBy(t.keywordExternalId, t.currency)
    .orderBy(desc(sql`sum(${t.spendCents})`), desc(sql`sum(${t.installs})`), asc(sql`max(${t.keyword})`))
    .limit(500);
  const totalSpend = rows.reduce((sum, row) => sum + Number.parseFloat(row.spend), 0);
  return {
    rows: rows.map((row) => {
      const taps = countOf(row.taps);
      const installs = countOf(row.installs);
      const spendCents = normalizeCents(row.spend);
      return {
        keywordId: row.keywordId,
        keyword: row.keyword,
        matchType: row.matchType,
        adGroupId: row.adGroupId,
        adGroupName: row.adGroupName,
        spendCents,
        impressions: row.impressions === null ? null : countOf(row.impressions),
        taps,
        installs,
        costPerInstallCents: divCents(spendCents, installs),
        conversionPercent: percent(installs, taps),
        spendSharePercent: totalSpend > 0 ? ((Number.parseFloat(row.spend) / totalSpend) * 100).toFixed(1) : null,
        countries: [...(row.countries ?? [])].sort(),
      };
    }),
    currencies: [...new Set(rows.map((row) => row.currency))].sort(),
    lastDay: span?.last ?? null,
    firstDay: span?.first ?? null,
  };
}
