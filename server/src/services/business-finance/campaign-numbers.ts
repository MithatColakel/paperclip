/**
 * Fork (finance, phase 2): the return numbers of ad campaigns (doc/business-finance.md §4.4, §4.5, §4.7), read from the
 * ledger, the cohorts and the measures and computed by the shared rules only (`returnCurve`, `returnRatioAt`,
 * `paybackDay`, `verdictFor` with `businessVerdictRule`); this file adds no calculation of its own besides the sums the
 * rules take as input. The stop card (`stop-cards.ts`) and the budget request card (`decision-cards.ts`: its evidence and
 * the expected effect, §4.10) read it, so a card judges a campaign with Getiri's rules.
 *
 * Per campaign:
 *   - the curve at 7 … 60 days over the install days with spend in the last 120 days (`BUSINESS_RETURN_LOOKBACK_DAYS`),
 *     on the company's income basis (net or gross), its payback day and the matured spend behind the 60-day value;
 *   - the verdict (§4.5) with the company's rule, or the area's own target as the profitable minimum: the area is the
 *     campaign's mapped area while it is live, else the area of its newest ad spend row (the default area resolved at
 *     write time, §6.6.6); the age counts from the campaign's first day with spend and the spend is its lifetime ad spend;
 *   - the month's spend (from the month's first day to its last complete day), its paid subscribers (Σ
 *     `new_paid_by_install` of install days in that window; null while no row exists, so "no data" never reads as 0)
 *     and the cost per paid subscriber.
 * Spend is the campaign's non-voided `ad_spend` rows of complete days (up to `asOfDay`). Every query filters by
 * `company_id` (H5); the file only reads, so it also runs inside a card's transaction.
 */
import { and, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import {
  businessAreas,
  businessCampaigns,
  businessCohortReturns,
  businessLedgerEntries,
  businessMeasures,
} from "@paperclipai/db";
import {
  BUSINESS_FINANCE_SETTINGS_DEFAULTS,
  BUSINESS_RETURN_AGES,
  BUSINESS_RETURN_LOOKBACK_DAYS,
  addDays,
  asOfDay as financeAsOfDay,
  businessMonthDays,
  businessMonthOfDay,
  businessVerdictRule,
  compareCents,
  normalizeCents,
  paybackDay,
  returnCurve,
  returnRatioAt,
  scaleCents,
  sumCents,
  verdictFor,
  verdictSampleOf,
  type BusinessCents,
  type BusinessCohortInput,
  type BusinessDay,
  type BusinessIncomeBasis,
  type BusinessMonth,
  type BusinessMonthDays,
  type BusinessPayback,
  type BusinessRatio,
  type BusinessReturnCurvePoint,
  type BusinessVerdictResult,
  type BusinessVerdictRule,
} from "@paperclipai/shared";
import type { BusinessFinanceSettingsRow } from "./access.js";
import { financeTimeZone, type FinanceDbExecutor } from "./sources.js";

/** One campaign's return numbers (see the file comment). */
export interface BusinessCampaignNumbers {
  campaignId: string;
  name: string;
  kind: string;
  channel: string;
  projectId: string | null;
  /** The mapped area, else the area of the newest ad spend row; null when neither exists. */
  areaId: string | null;
  roadmapItemId: string | null;
  brandSearch: boolean;
  curve: BusinessReturnCurvePoint[];
  /** A matured install day without a cohort row was left out (a pull gap, §4.4). */
  incomplete: boolean;
  ratios: { d7: BusinessRatio | null; d30: BusinessRatio | null; d60: BusinessRatio | null };
  /** The ratio at the rule's `verdictDays` (30, 45 or 60), the one the verdict reads. */
  verdictRatio: BusinessRatio | null;
  /** Spend of the install days behind the 60-day value (the weight of §4.10's expected effect). */
  maturedSpend60Cents: BusinessCents;
  payback: BusinessPayback;
  rule: BusinessVerdictRule;
  verdict: BusinessVerdictResult;
  /** First day with spend (lifetime), null without any. */
  startDay: BusinessDay | null;
  lifetimeSpendCents: BusinessCents;
  month: BusinessMonth;
  monthSpendCents: BusinessCents;
  /**
   * Fork (finance) phase-2 integration, decision 5: spend of the last 30 complete days (`asOfDay − 29` … `asOfDay`), the
   * stop card's "ayda yaklaşık" clause, so a card opened early in a month does not read a partial month as a month.
   */
  last30SpendCents: BusinessCents;
  /** Σ `new_paid_by_install` with install day in the month; null while no row exists. */
  paidSubscribers: number | null;
  /** Month spend ÷ paid subscribers; null without a paid subscriber. */
  costPerSubscriberCents: BusinessCents | null;
  /**
   * Fork (finance, owner 2026-12-04 "kurulum maliyetine göre"): the ad channel's installs of the month's complete days
   * (Σ `ad_installs`, the device's rows); null while no row exists, so "no data" never reads as 0.
   */
  monthInstalls: number | null;
  /** Month spend ÷ month installs (CPI); null without an install. */
  costPerInstallCents: BusinessCents | null;
}

export interface BusinessCampaignNumbersResult {
  asOfDay: BusinessDay;
  month: BusinessMonth;
  basis: BusinessIncomeBasis;
  campaigns: Map<string, BusinessCampaignNumbers>;
}

/** Days of `last30SpendCents` (decision 5 of the phase-2 integration, 2026-11-29). */
const LAST_SPEND_DAYS = 30;

/** The verdict settings of the company (the §11 defaults while it has no settings row). */
function verdictSettings(settings: BusinessFinanceSettingsRow | null) {
  const defaults = BUSINESS_FINANCE_SETTINGS_DEFAULTS;
  return {
    verdictDays: settings?.verdictDays ?? defaults.verdictDays,
    verdictProfitableMin: settings?.verdictProfitableMin ?? defaults.verdictProfitableMin,
    verdictBorderlineMin: settings?.verdictBorderlineMin ?? defaults.verdictBorderlineMin,
    earlyAgeDays: settings?.earlyAgeDays ?? defaults.earlyAgeDays,
    earlySpendMinCents: settings?.earlySpendMinCents ?? defaults.earlySpendMinCents,
  };
}

/** The company's income basis (`net` unless the owner chose `gross`). */
export function businessIncomeBasisOf(settings: Pick<BusinessFinanceSettingsRow, "incomeBasis"> | null): BusinessIncomeBasis {
  return settings?.incomeBasis === "gross" ? "gross" : "net";
}

/**
 * Ad campaigns of the company with ad spend on the month's complete days (non-voided rows, a positive sum): Getiri's ad
 * rows of the month (`returns.ts`) and, phase-2 integration, the running campaigns the summary may ask a stop card for
 * (`stop-attention.ts`). Moved here from `returns.ts` so both read it without an import cycle.
 */
export async function loadBusinessMonthAdCampaignIds(executor: FinanceDbExecutor, companyId: string, view: BusinessMonthDays): Promise<string[]> {
  if (view.throughDay === null) return [];
  const rows = await executor
    .select({ id: businessLedgerEntries.businessCampaignId })
    .from(businessLedgerEntries)
    .innerJoin(
      businessCampaigns,
      and(
        eq(businessCampaigns.id, businessLedgerEntries.businessCampaignId),
        eq(businessCampaigns.companyId, companyId),
        eq(businessCampaigns.kind, "ad_campaign"),
      ),
    )
    .where(
      and(
        eq(businessLedgerEntries.companyId, companyId),
        eq(businessLedgerEntries.category, "ad_spend"),
        isNull(businessLedgerEntries.voidedAt),
        isNotNull(businessLedgerEntries.businessCampaignId),
        gte(businessLedgerEntries.day, view.firstDay),
        lte(businessLedgerEntries.day, view.throughDay),
      ),
    )
    .groupBy(businessLedgerEntries.businessCampaignId)
    .having(sql`sum(${businessLedgerEntries.usdCents}) > 0`);
  return rows.map((row) => row.id as string);
}

function countOf(text: string | null | undefined): number {
  if (text === null || text === undefined) return 0;
  const value = Number.parseFloat(text);
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/**
 * The return numbers of the given campaigns of one company (see the file comment). `month` defaults to the month of
 * the last complete day, so the month's spend always covers complete days. Unknown ids and other companies' campaigns
 * are left out of the result.
 */
export async function loadBusinessCampaignNumbers(
  executor: FinanceDbExecutor,
  input: { companyId: string; settings: BusinessFinanceSettingsRow | null; campaignIds: readonly string[]; now: Date; month?: BusinessMonth },
): Promise<BusinessCampaignNumbersResult> {
  const { companyId, settings } = input;
  const asOf = financeAsOfDay(input.now, financeTimeZone(settings));
  const month = input.month ?? businessMonthOfDay(asOf);
  const basis = businessIncomeBasisOf(settings);
  const result: BusinessCampaignNumbersResult = { asOfDay: asOf, month, basis, campaigns: new Map() };
  const ids = [...new Set(input.campaignIds)];
  if (ids.length === 0) return result;

  const campaignRows = await executor
    .select({
      id: businessCampaigns.id,
      name: businessCampaigns.name,
      kind: businessCampaigns.kind,
      channel: businessCampaigns.channel,
      projectId: businessCampaigns.projectId,
      areaId: businessCampaigns.areaId,
      roadmapItemId: businessCampaigns.roadmapItemId,
      brandSearch: businessCampaigns.brandSearch,
    })
    .from(businessCampaigns)
    .where(and(eq(businessCampaigns.companyId, companyId), inArray(businessCampaigns.id, ids)));
  if (campaignRows.length === 0) return result;
  const known = campaignRows.map((row) => row.id);

  const view = businessMonthDays(month, asOf);
  const lookbackFrom = addDays(asOf, -(BUSINESS_RETURN_LOOKBACK_DAYS - 1));
  // The daily rows below start at the look-back (120 days), so they always hold the last 30 days too.
  const last30From = addDays(asOf, -(LAST_SPEND_DAYS - 1));
  // "YYYY-MM-DD" strings order as days do.
  const dailyFrom = lookbackFrom < view.firstDay ? lookbackFrom : view.firstDay;
  const spendWhere = and(
    eq(businessLedgerEntries.companyId, companyId),
    inArray(businessLedgerEntries.businessCampaignId, known),
    eq(businessLedgerEntries.category, "ad_spend"),
    isNull(businessLedgerEntries.voidedAt),
    lte(businessLedgerEntries.day, asOf),
  );

  const lifetimeRows = await executor
    .select({
      campaignId: businessLedgerEntries.businessCampaignId,
      total: sql<string>`coalesce(sum(${businessLedgerEntries.usdCents}), 0)::text`,
      firstDay: sql<string | null>`(min(${businessLedgerEntries.day}) filter (where ${businessLedgerEntries.usdCents} > 0))::text`,
    })
    .from(businessLedgerEntries)
    .where(spendWhere)
    .groupBy(businessLedgerEntries.businessCampaignId);
  const lifetime = new Map(lifetimeRows.map((row) => [row.campaignId as string, row]));

  const dailyRows = await executor
    .select({
      campaignId: businessLedgerEntries.businessCampaignId,
      day: businessLedgerEntries.day,
      usdCents: sql<string>`sum(${businessLedgerEntries.usdCents})::text`,
    })
    .from(businessLedgerEntries)
    .where(and(spendWhere, gte(businessLedgerEntries.day, dailyFrom)))
    .groupBy(businessLedgerEntries.businessCampaignId, businessLedgerEntries.day);
  const dailyByCampaign = new Map<string, Array<{ day: BusinessDay; usdCents: string }>>();
  for (const row of dailyRows) {
    const list = dailyByCampaign.get(row.campaignId as string) ?? [];
    list.push({ day: row.day, usdCents: row.usdCents });
    dailyByCampaign.set(row.campaignId as string, list);
  }

  // A mapping counts while its area is live (phase-2 integration: an archived area takes no new rows, §6.6.6).
  const mappedIds = [...new Set(campaignRows.map((row) => row.areaId).filter((id): id is string => id !== null))];
  const liveMapped = new Set(
    mappedIds.length === 0
      ? []
      : (
        await executor
          .select({ id: businessAreas.id })
          .from(businessAreas)
          .where(and(eq(businessAreas.companyId, companyId), inArray(businessAreas.id, mappedIds), ne(businessAreas.status, "archived")))
      ).map((row) => row.id),
  );
  const mappingOf = (row: (typeof campaignRows)[number]) => (row.areaId !== null && liveMapped.has(row.areaId) ? row.areaId : null);
  // The area an unmapped campaign's rows were written to: the area of its newest ad spend row.
  const unmapped = campaignRows.filter((row) => mappingOf(row) === null).map((row) => row.id);
  const rowAreas = new Map<string, { areaId: string; lastDay: string }>();
  if (unmapped.length > 0) {
    const areaRows = await executor
      .select({
        campaignId: businessLedgerEntries.businessCampaignId,
        areaId: businessLedgerEntries.areaId,
        lastDay: sql<string>`max(${businessLedgerEntries.day})::text`,
      })
      .from(businessLedgerEntries)
      .where(
        and(
          eq(businessLedgerEntries.companyId, companyId),
          inArray(businessLedgerEntries.businessCampaignId, unmapped),
          eq(businessLedgerEntries.category, "ad_spend"),
          isNull(businessLedgerEntries.voidedAt),
          isNotNull(businessLedgerEntries.areaId),
        ),
      )
      .groupBy(businessLedgerEntries.businessCampaignId, businessLedgerEntries.areaId);
    for (const row of areaRows) {
      const campaignId = row.campaignId as string;
      const current = rowAreas.get(campaignId);
      if (!current || row.lastDay > current.lastDay || (row.lastDay === current.lastDay && (row.areaId as string) < current.areaId)) {
        rowAreas.set(campaignId, { areaId: row.areaId as string, lastDay: row.lastDay });
      }
    }
  }
  const areaIdOf = (row: (typeof campaignRows)[number]) => mappingOf(row) ?? rowAreas.get(row.id)?.areaId ?? null;
  const areaIds = [...new Set(campaignRows.map(areaIdOf).filter((id): id is string => id !== null))];
  const targets = new Map<string, string | null>(
    areaIds.length === 0
      ? []
      : (
        await executor
          .select({ id: businessAreas.id, target: businessAreas.returnTargetRatio })
          .from(businessAreas)
          .where(and(eq(businessAreas.companyId, companyId), inArray(businessAreas.id, areaIds)))
      ).map((row) => [row.id, row.target] as const),
  );

  const cohortRows = await executor
    .select({
      campaignId: businessCohortReturns.businessCampaignId,
      installDay: businessCohortReturns.installDay,
      ageDays: businessCohortReturns.ageDays,
      netCents: businessCohortReturns.netCents,
      grossCents: businessCohortReturns.grossCents,
      installs: businessCohortReturns.installs,
      paidSubscribers: businessCohortReturns.paidSubscribers,
    })
    .from(businessCohortReturns)
    .where(
      and(
        eq(businessCohortReturns.companyId, companyId),
        eq(businessCohortReturns.scope, "campaign"),
        inArray(businessCohortReturns.businessCampaignId, known),
        gte(businessCohortReturns.installDay, lookbackFrom),
        lte(businessCohortReturns.installDay, asOf),
        inArray(businessCohortReturns.ageDays, [...BUSINESS_RETURN_AGES]),
      ),
    );
  const cohortsByCampaign = new Map<string, BusinessCohortInput[]>();
  for (const row of cohortRows) {
    const list = cohortsByCampaign.get(row.campaignId as string) ?? [];
    list.push({
      installDay: row.installDay,
      ageDays: row.ageDays,
      netCents: row.netCents,
      grossCents: row.grossCents,
      installs: row.installs,
      paidSubscribers: row.paidSubscribers,
    });
    cohortsByCampaign.set(row.campaignId as string, list);
  }

  const paidRows = view.throughDay === null
    ? []
    : await executor
      .select({
        campaignId: businessMeasures.businessCampaignId,
        total: sql<string>`sum(${businessMeasures.value})::text`,
      })
      .from(businessMeasures)
      .where(
        and(
          eq(businessMeasures.companyId, companyId),
          eq(businessMeasures.metric, "new_paid_by_install"),
          inArray(businessMeasures.businessCampaignId, known),
          gte(businessMeasures.day, view.firstDay),
          lte(businessMeasures.day, view.throughDay),
        ),
      )
      .groupBy(businessMeasures.businessCampaignId);
  const paid = new Map(paidRows.map((row) => [row.campaignId as string, countOf(row.total)]));
  // Fork (finance, owner 2026-12-04): the ad channel's installs of the month, for the CPI.
  const installRows = view.throughDay === null
    ? []
    : await executor
      .select({
        campaignId: businessMeasures.businessCampaignId,
        total: sql<string>`sum(${businessMeasures.value})::text`,
      })
      .from(businessMeasures)
      .where(
        and(
          eq(businessMeasures.companyId, companyId),
          eq(businessMeasures.metric, "ad_installs"),
          inArray(businessMeasures.businessCampaignId, known),
          gte(businessMeasures.day, view.firstDay),
          lte(businessMeasures.day, view.throughDay),
        ),
      )
      .groupBy(businessMeasures.businessCampaignId);
  const installsOf = new Map(installRows.map((row) => [row.campaignId as string, countOf(row.total)]));

  const ruleSettings = verdictSettings(settings);
  for (const row of campaignRows) {
    const daily = dailyByCampaign.get(row.id) ?? [];
    const { curve, incomplete } = returnCurve({ cohorts: cohortsByCampaign.get(row.id) ?? [], spend: daily, asOfDay: asOf, basis });
    const areaId = areaIdOf(row);
    const rule = businessVerdictRule(ruleSettings, areaId ? targets.get(areaId) ?? null : null);
    const life = lifetime.get(row.id);
    const lifetimeSpendCents = normalizeCents(life?.total ?? "0");
    const startDay = life?.firstDay ?? null;
    const verdictRatio = returnRatioAt(curve, rule.verdictDays);
    const monthSpendCents = view.throughDay === null
      ? normalizeCents("0")
      : sumCents(daily.filter((entry) => entry.day >= view.firstDay && entry.day <= (view.throughDay as string)).map((entry) => entry.usdCents));
    const paidSubscribers = paid.has(row.id) ? paid.get(row.id)! : null;
    const monthInstalls = installsOf.has(row.id) ? installsOf.get(row.id)! : null;
    // Fork (finance, owner 2026-12-04, plan K2): the value the verdict reads gives no verdict while it is thin.
    const verdictSample = verdictSampleOf(curve.find((point) => point.ageDays === rule.verdictDays));
    result.campaigns.set(row.id, {
      campaignId: row.id,
      name: row.name,
      kind: row.kind,
      channel: row.channel,
      projectId: row.projectId,
      areaId,
      roadmapItemId: row.roadmapItemId,
      brandSearch: row.brandSearch,
      curve,
      incomplete,
      ratios: { d7: returnRatioAt(curve, 7), d30: returnRatioAt(curve, 30), d60: returnRatioAt(curve, 60) },
      verdictRatio,
      maturedSpend60Cents: curve.find((point) => point.ageDays === 60)?.basisSpendCents ?? normalizeCents("0"),
      payback: paybackDay(curve),
      rule,
      verdict: verdictFor({ ratio: verdictRatio, startDay, asOfDay: asOf, lifetimeSpendCents, rule, sample: verdictSample }),
      startDay,
      lifetimeSpendCents,
      month,
      monthSpendCents,
      last30SpendCents: sumCents(daily.filter((entry) => entry.day >= last30From && entry.day <= asOf).map((entry) => entry.usdCents)),
      paidSubscribers,
      costPerSubscriberCents:
        paidSubscribers !== null && paidSubscribers > 0 && compareCents(monthSpendCents, 0) > 0
          ? scaleCents(monthSpendCents, 1n, BigInt(paidSubscribers))
          : null,
      monthInstalls,
      costPerInstallCents:
        monthInstalls !== null && monthInstalls > 0 && compareCents(monthSpendCents, 0) > 0
          ? scaleCents(monthSpendCents, 1n, BigInt(monthInstalls))
          : null,
    });
  }
  return result;
}
